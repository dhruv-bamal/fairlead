import { setTimeout as sleep } from "node:timers/promises";
import { makeRunClaude, QuotaError, type Usage } from "./claude.ts";
import { loadConfig, VERSION, type Config, readSecret } from "./config.ts";
import type { JobContext } from "./context.ts";
import { call, connect, type Db } from "./db.ts";
import { getJson, getPageText } from "./fetch.ts";
import { connectGmail, GmailSignInError, readCredentials } from "./gmail.ts";
import { runJob } from "./jobs/index.ts";
import { reportGmail } from "./jobs/mail.ts";
import { istDate } from "./jobs/strategy.ts";
import { errorText, log } from "./log.ts";
import { awakeTimeout, isAwake, keepAwake } from "./power.ts";
import { signJob, verifyJob } from "@fairlead/core/signing";

type Row = { id: string; kind: string; payload: string; signature: string };
const POLL_MS = 8_000;
const HEARTBEAT_MS = 45_000;
const JOB_TIMEOUT_MS = 25 * 60_000;
const DAILY_FROM_HOUR = 8;
/** Read from the Keychain for each job, so connecting Gmail needs no restart. */
const gmail = () => { const c = readCredentials(); return c && connectGmail(c); };

/** The job this worker is doing now. A job left by an earlier worker is never kept alive. */
let working: string | null = null;
/** Tells the app this Mac is alive, and keeps the current job. */
export const heartbeat = (db: Db, ready: boolean, quota: unknown = null) =>
  call(db, "worker_heartbeat", { p_version: VERSION, p_ready: ready, p_detail: ready ? null : "Claude is not signed in on the Mac.", p_quota: quota, p_job: working });

/** From 8 in the morning in India, asks for the day's check once. The database allows only one a day. */
export async function startDaily(db: Db, signingKey: string, now = new Date()): Promise<boolean> {
  const hour = Number(now.toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }));
  if (hour < DAILY_FROM_HOUR) return false;
  const job = signJob({ kind: "daily", params: {} }, signingKey);
  await call(db, "queue_daily", { p_id: job.id, p_payload: job.payload, p_signature: job.signature });
  return true;
}

export async function processOne(db: Db, config: Pick<Config, "signingKey" | "claudeToken">, over: Partial<JobContext> = {}, stop?: AbortSignal): Promise<boolean> {
  const [row] = await call<Row[]>(db, "claim_job");
  if (!row) return false;
  working = row.id;
  const usage: Usage[] = [];
  const started = Date.now();
  const cancel = new AbortController();
  const limit = awakeTimeout(JOB_TIMEOUT_MS, new Error(`This took longer than ${JOB_TIMEOUT_MS / 60_000} minutes, so it was stopped. Start it again.`));
  const signals = [cancel.signal, limit.signal, ...(stop ? [stop] : [])];
  const letSleep = keepAwake();
  // Events are written one after another so the live view keeps their real order.
  let chain: Promise<unknown> = Promise.resolve();
  const ctx: JobContext = {
    jobId: row.id, db, getJson, getPageText, gmail, usage, signal: AbortSignal.any(signals),
    runClaude: config.claudeToken ? makeRunClaude(config.claudeToken) : () => Promise.reject(new Error("Claude is not signed in on the Mac. Run: npm run setup:worker")),
    emit: (kind, message, url) => {
      chain = chain.then(() => call(db, "log_agent_event", { p_job: row.id, p_kind: kind, p_message: message, p_url: url ?? null }))
        .catch((e) => {
          // The database refuses events for a job you cancelled; that is how the worker finds out.
          if (errorText(e).includes("job_not_running")) cancel.abort(new Error("You stopped this."));
        });
    },
    onQuota: (quota) => void heartbeat(db, true, { ...(quota as object), at: new Date().toISOString() }).catch(() => {}),
    ...over,
  };
  log("info", "job.start", { job: row.id, kind: row.kind });
  let ok = false;
  let error: string | null = null;
  let summary: Record<string, unknown> = {};
  try {
    summary = await runJob(ctx, verifyJob(row, config.signingKey));
    ctx.signal.throwIfAborted();
    ok = true;
  } catch (e) {
    // What a job throws when it is stopped varies, so the reason for stopping is reported instead.
    error = errorText(ctx.signal.aborted ? ctx.signal.reason : e);
    ctx.emit(e instanceof QuotaError ? "quota" : "error", error);
  } finally {
    limit.clear();
    letSleep();
  }
  await chain;
  await call(db, "finish_job", { p_job: row.id, p_ok: ok, p_error: error, p_summary: { ...summary, usage, seconds: Math.round((Date.now() - started) / 1000) } })
    .catch((e) => log("warn", "job.finish_skipped", { job: row.id, reason: errorText(e) }));
  working = null;
  log(ok ? "info" : "error", "job.end", { job: row.id, ok, error, usage });
  return true;
}

async function main() {
  const config = loadConfig();
  const db = await connect(config);
  const stop = new AbortController();
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => stop.abort(new Error("The worker on your Mac was restarted. Start this again.")));
  const beat = () =>
    heartbeat(db, !!config.claudeToken)
      .catch((e) => log("warn", "heartbeat.failed", { reason: errorText(e) }));
  // Notices when Gmail is connected or disconnected, without a restart. A failed report is tried again.
  let reported: string | null | undefined;
  const checkGmail = async () => {
    const saved = readSecret("gmail");
    if (saved === reported) return;
    await reportGmail(db, gmail()).then(() => { reported = saved; }, (e) => {
      if (e instanceof GmailSignInError) reported = saved;
      log("warn", "gmail.check_failed", { reason: errorText(e) });
    });
  };
  await beat();
  await checkGmail();
  const timer = setInterval(() => void beat().then(checkGmail), HEARTBEAT_MS);
  log("info", "worker.ready", { version: VERSION, claude: !!config.claudeToken });
  let asked = "";
  let retry = 0;
  const pause = () => sleep(POLL_MS, undefined, { signal: stop.signal }).catch(() => {});
  while (!stop.signal.aborted) {
    // A run started while the Mac is only half awake is cut off seconds later, so it waits in the queue.
    if (!(await isAwake())) { await pause(); continue; }
    if (asked !== istDate() && Date.now() > retry) {
      retry = Date.now() + 5 * 60_000;
      if (await startDaily(db, config.signingKey).catch((e) => (log("warn", "daily.failed", { reason: errorText(e) }), false))) asked = istDate();
    }
    const worked = await processOne(db, config, {}, stop.signal).catch((e) => (log("warn", "poll.failed", { reason: errorText(e) }), false));
    if (!worked) await pause();
  }
  clearInterval(timer);
  log("info", "worker.stopped");
  process.exit(0);
}

if (import.meta.main) main().catch((e) => (log("error", "worker.crashed", { reason: errorText(e) }), process.exit(1)));
