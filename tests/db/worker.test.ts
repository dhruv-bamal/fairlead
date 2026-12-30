import { randomBytes } from "node:crypto";
import { signJob } from "@fairlead/core/signing";
import { beforeEach, expect, it } from "vitest";
import { call, connect } from "../../apps/worker/src/db.ts";
import { heartbeat, processOne } from "../../apps/worker/src/main.ts";
import { fakeGmail } from "./gmail.ts";
import { admin, clean, publishable, SIGNING_KEY, signIn, url } from "./local.ts";

beforeEach(clean);

it("signs in again when its sign-in ran out", async () => {
  const { data } = await (await signIn("worker", "worker")).auth.getUser();
  const password = randomBytes(18).toString("base64url");
  await admin.auth.admin.updateUserById(data.user!.id, { password });
  const db = await connect({ supabaseUrl: url, supabaseKey: publishable, workerEmail: data.user!.email!, workerPassword: password });
  await db.auth.signOut({ scope: "local" });
  expect((await db.rpc("claim_job")).error?.message).toBe("permission denied for function claim_job");
  // Several calls at once share one new sign-in.
  expect(await Promise.all([call(db, "claim_job"), call(db, "claim_job")])).toEqual([[], []]);
  await db.auth.signOut({ scope: "local" });
});

it("fails a search left by a dead worker, so a new one can start", async () => {
  const [owner, worker] = [await signIn("owner", "owner"), await signIn("worker", "worker")];
  const search = () => signJob({ kind: "discover", params: { target: 1 } }, SIGNING_KEY);
  const left = search();
  expect((await owner.from("agent_jobs").insert(left)).error).toBeNull();
  expect((await worker.rpc("claim_job")).data).toHaveLength(1);
  // The worker dies here with two seconds left on its lease. The one launchd starts next only knows it is alive.
  await admin.from("agent_jobs").update({ lease_expires_at: new Date(Date.now() + 2_000).toISOString() }).eq("id", left.id);
  await heartbeat(worker, true);
  await new Promise((r) => setTimeout(r, 2_500));
  await heartbeat(worker, true);
  expect((await worker.rpc("claim_job")).data).toEqual([]);
  expect((await owner.from("agent_jobs").select("status, error").eq("id", left.id).single()).data).toEqual({ status: "failed", error: "The Mac worker stopped before finishing." });
  expect((await owner.from("agent_jobs").insert(search())).error).toBeNull();
});

it("keeps the lease of the job it is working on, also after the Mac slept", async () => {
  const [owner, worker] = [await signIn("owner", "owner"), await signIn("worker", "worker")];
  const job = signJob({ kind: "mail", params: {} }, SIGNING_KEY);
  await owner.from("agent_jobs").insert(job);
  const lease = async () => Date.parse((await admin.from("agent_jobs").select("lease_expires_at").eq("id", job.id).single()).data!.lease_expires_at) - Date.now();
  const box = fakeGmail({ inbox: [] });
  let kept = 0;
  await processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "x" }, { gmail: () => ({ ...box.gmail, search: async () => {
    await admin.from("agent_jobs").update({ lease_expires_at: new Date(Date.now() - 3_600_000).toISOString() }).eq("id", job.id);
    await heartbeat(worker, true);
    kept = await lease();
    return [];
  } }) });
  expect(kept).toBeGreaterThan(150_000);
  expect((await owner.from("agent_jobs").select("status").eq("id", job.id).single()).data).toEqual({ status: "succeeded" });
});

it("says why a daily check was cut short, without repeating it", async () => {
  const [owner, worker] = [await signIn("owner", "owner"), await signIn("worker", "worker")];
  const job = signJob({ kind: "daily", params: {} }, SIGNING_KEY);
  // Only the worker may queue the daily check.
  expect(await call(worker, "queue_daily", { p_id: job.id, p_payload: job.payload, p_signature: job.signature })).toBe(true);
  const stop = new AbortController();
  const box = fakeGmail({ inbox: [{ id: "18c100000", thread: "18c100000", from_name: "Acme Hiring", from_email: "no-reply@greenhouse.io", subject: "Your application to Acme", snippet: "", received_at: new Date(Date.now() - 3_600_000).toISOString(), sender_ok: true, bulk: false, text: "Thank you for applying to Acme." }] });
  await processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "x" }, {
    gmail: () => box.gmail,
    runClaude: async () => { stop.abort(new Error("The worker on your Mac was restarted.")); throw new Error("Claude Code process aborted by user"); },
  }, stop.signal);
  const { data } = await owner.from("agent_jobs").select("status, error").eq("id", job.id).single();
  expect(data).toEqual({ status: "failed", error: "The worker on your Mac was restarted." });
  const { data: events } = await owner.from("agent_events").select("message").eq("job_id", job.id).eq("kind", "error");
  expect(events).toEqual([{ message: "The worker on your Mac was restarted." }]);
});
