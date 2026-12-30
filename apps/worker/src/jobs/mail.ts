import {
  BLANK, checkDraft, composeMessage, gradeMail, hideCodes, jobInEmail, jobsFor, mailClaim, noReply, normalText, privateTokens, worthReading, MAIL_KINDS,
  type Dossier, type DraftContext, type Mail, type MailClaim, type MailHeader, type MailJob, type MailKind, type SenderHistory,
} from "@fairlead/core";
import { z } from "zod";
import { MODELS } from "../claude.ts";
import type { JobContext } from "../context.ts";
import { call, type Db } from "../db.ts";
import { pool } from "../fetch.ts";
import { GmailSignInError, type Gmail } from "../gmail.ts";
import { mailSystem, replySystem, untrusted } from "../prompts.ts";
import { loadProfile } from "./discover.ts";
import { profileForMatching } from "./match.ts";

const DAY = 86_400_000;
const FIRST_DAYS = 30;
/** How many emails one sync looks at. The oldest come first, and the rest wait for the next sync. */
const MAX_LISTED = 1500;
const MAX_READ = 40;
const BATCH = 8;
const TEXT = 3000;
const seconds = (ms: number) => Math.floor(ms / 1000);

/** Tells the app whether Gmail works. It never sends the sign-in itself. */
export async function reportGmail(db: Db, gmail: Gmail | null): Promise<void> {
  const report = (connected: boolean, address: string | null, error: string | null) =>
    call(db, "report_mail", { p_connected: connected, p_address: address, p_can_draft: !!gmail?.can.draft, p_can_remind: !!gmail?.can.remind, p_error: error });
  if (!gmail) return void (await report(false, null, null));
  try {
    await report(true, await gmail.address(), null);
  } catch (e) {
    if (e instanceof GmailSignInError) await report(false, null, e.message);
    throw e;
  }
}

const connected = async (ctx: JobContext) => {
  const gmail = ctx.gmail();
  if (!gmail) throw new Error("Gmail is not connected. Run on your Mac: npm run setup:gmail");
  await reportGmail(ctx.db, gmail);
  return gmail;
};

type Earlier = { from: string; subject: string; says: "spam" | "not_spam" | null; confirms: { from_name: string; quote: string | null; summary: string } | null };
type Context = { synced_to: string | null; known: string[]; earlier: Earlier[]; recheck: string[]; jobs: MailJob[]; approved: { id: string; to: string; subject: string; since: string }[] };

/** What is already known about the senders, so an invitation from nowhere stands out. */
function historyOf({ earlier, jobs }: Context, arriving: MailHeader[]): SenderHistory {
  const said = (says: Earlier["says"]) => earlier.filter((e) => e.says === says).map((e) => e.from);
  return {
    applied: [...earlier.flatMap((e) => (e.confirms ? jobInEmail({ subject: e.subject, ...e.confirms }).company || [] : [])), ...jobs.filter((j) => !["discovered", "shortlisted", "preparing", "withdrawn"].includes(j.stage)).map((j) => j.company)],
    mails: [...earlier.map((e) => ({ from: e.from, subject: e.subject })), ...arriving.map((m) => ({ from: m.from_email, subject: m.subject }))],
    spam: said("spam"), fine: said("not_spam"),
  };
}

/** Claude's reading of a few emails, in the same order. */
async function sortMails(ctx: JobContext, mails: Mail[], jobs: MailJob[]): Promise<(MailClaim | undefined)[]> {
  const run = await ctx.runClaude({
    model: MODELS.mail, system: mailSystem, maxTurns: 4, schema: mailClaim, signal: ctx.signal, onQuota: ctx.onQuota,
    prompt: `Sort these emails.\n\n${mails.map((m, n) => untrusted("email", {
      n: n + 1, arrived: new Date(m.received_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" }),
      from: `${m.from_name} <${m.from_email}>`, subject: m.subject, text: m.text.slice(0, TEXT), saved_jobs: jobsFor(m, jobs).map((j) => ({ id: j.id, company: j.company, title: j.title })),
    })).join("\n\n")}`,
  });
  ctx.usage.push(run.usage);
  const claims = mailClaim.parse(run.output).emails;
  return mails.map((_, n) => claims.find((c) => c.n === n + 1));
}
const readMail = async (gmail: Gmail, id: string): Promise<Mail> => { const m = await gmail.read(id); return { ...m, subject: hideCodes(m.subject), text: hideCodes(m.text) }; };

/** Looks again at emails saved before the spam check existed. It can only move one aside. */
async function recheckSpam(ctx: JobContext, gmail: Gmail, context: Context, history: SenderHistory): Promise<number> {
  let moved = 0;
  for (let i = 0; i < context.recheck.length; i += BATCH) {
    if (ctx.signal.aborted) throw new Error("Stopped.");
    // One that was deleted from Gmail since is left as it is.
    const mails = (await pool(context.recheck.slice(i, i + BATCH), 4, (id) => readMail(gmail, id).catch((e) => { if (e instanceof GmailSignInError) throw e; return null; }))).filter((m) => m !== null);
    if (!mails.length) continue;
    const claims = await sortMails(ctx, mails, context.jobs);
    for (const [n, m] of mails.entries()) {
      const { spam = false, spam_signs = [] } = gradeMail(claims[n], m, context.jobs, history);
      if (await call<boolean>(ctx.db, "record_spam_check", { p_job: ctx.jobId, p_gmail_id: m.id, p_signs: spam_signs, p_spam: spam })) moved++;
    }
  }
  if (moved) ctx.emit("found", `${moved} older ${moved === 1 ? "email" : "emails"} moved to likely spam`);
  return moved;
}

/** Reads new emails and records the ones about jobs. The full text stays on this Mac, apart from what Claude needs to sort it. */
export async function syncMail(ctx: JobContext) {
  const gmail = await connected(ctx);
  const load = () => call<Context>(ctx.db, "mail_context", { p_job: ctx.jobId });
  let context = await load();
  const started = Date.now();

  const sent = await findSent(ctx, gmail, context.approved);
  if (sent) context = await load();

  const since = context.synced_to ? Date.parse(context.synced_to) - 2 * DAY : started - FIRST_DAYS * DAY;
  ctx.emit("stage", context.synced_to ? "Looking for new emails" : `Looking at the last ${FIRST_DAYS} days of email`);
  const known = new Set(context.known);
  // Gmail lists the newest first. Stopping at a limit there would lose the oldest for good.
  const ids = (await gmail.search(`-from:me -in:chats -in:drafts after:${seconds(since)}`, Infinity)).filter((id) => !known.has(id)).reverse();
  const headers: Awaited<ReturnType<Gmail["header"]>>[] = [];
  const synced = context.synced_to ? Date.parse(context.synced_to) : 0;
  // The last two days are looked at twice, so only emails after them count towards the limit. Otherwise a busy day would use it up.
  do headers.push(...await pool(ids.slice(headers.length, headers.length + MAX_LISTED), 8, (id) => (ctx.signal.aborted ? Promise.reject(new Error("Stopped.")) : gmail.header(id))));
  while (headers.length < ids.length && headers.filter((h) => Date.parse(h.received_at) > synced).length < MAX_LISTED);
  const later = ids.length - headers.length;
  const wanted = headers.filter((h) => worthReading(h, context.jobs)).sort((a, b) => a.received_at.localeCompare(b.received_at));
  const now = wanted.slice(0, MAX_READ);
  ctx.emit("stage", `${headers.length} new ${headers.length === 1 ? "email" : "emails"}, ${wanted.length} may be about a job`);

  const history = historyOf(context, wanted);
  const count = { changed: 0, review: 0, spam: 0 };
  // Saved after each batch, so a usage limit in the middle loses nothing.
  for (let i = 0; i < now.length; i += BATCH) {
    if (ctx.signal.aborted) throw new Error("Stopped.");
    const mails = await pool(now.slice(i, i + BATCH), 4, (h) => readMail(gmail, h.id));
    const claims = await sortMails(ctx, mails, context.jobs);
    for (const [n, m] of mails.entries()) {
      const row = gradeMail(claims[n], m, context.jobs, history);
      const outcome = await call<string>(ctx.db, "record_email", { p_job: ctx.jobId, p: row });
      if (outcome === "done") count.changed++;
      if (outcome === "review") count.review++;
      if (outcome === "spam") count.spam++;
      const company = context.jobs.find((j) => j.id === row.application_id)?.company;
      if (outcome === "done" || outcome === "review") ctx.emit("found", `${MAIL_KINDS[row.kind as MailKind]}${company ? `, ${company}` : ""}${outcome === "review" ? ": needs your review" : ""}`);
    }
    await call(ctx.db, "finish_sync", { p_job: ctx.jobId, p_synced_to: mails.at(-1)!.received_at });
  }
  if (context.recheck.length) count.spam += await recheckSpam(ctx, gmail, context, history);
  const waiting = wanted.length - now.length;
  if (!waiting) await call(ctx.db, "finish_sync", { p_job: ctx.jobId, p_synced_to: later ? headers.reduce((t, h) => (h.received_at > t ? h.received_at : t), "") : new Date(started).toISOString() });
  ctx.emit("stage", `${count.changed} recorded, ${count.review} for you to review${count.spam ? `, ${count.spam} likely spam` : ""}${waiting ? `. ${waiting} more are waiting, so sync again` : ""}${later ? `. ${later} newer emails are waiting, so sync again` : ""}`);
  return { emails: headers.length, read: now.length, ...count, sent, waiting, later };
}

/** Marks an approved message as sent once it is in your Sent folder, to that address and with that subject. */
async function findSent(ctx: JobContext, gmail: Gmail, approved: Context["approved"]): Promise<number> {
  const plain = (s: string) => normalText(s).replace(/^(?:re|fwd?):\s*/, "");
  let found = 0;
  for (const m of approved.slice(0, 20)) {
    if (ctx.signal.aborted) break;
    const ids = await gmail.search(`in:sent to:${m.to} after:${seconds(Date.parse(m.since))}`, 5);
    const headers = await pool(ids, 3, (id) => gmail.header(id));
    if (!headers.some((h) => plain(h.subject) === plain(m.subject))) continue;
    // A follow-up is refused here until its first message is recorded as sent.
    const ok = await call(ctx.db, "record_sent", { p_job: ctx.jobId, p_message: m.id }).then(() => true, () => false);
    if (ok) found++;
  }
  if (found) ctx.emit("found", `${found} approved ${found === 1 ? "message was" : "messages were"} in your Sent folder`);
  return found;
}

export const replyClaim = z.object({ body: z.string().trim().min(1).max(1600).describe("No greeting and no sign-off") });

/** This run sees the email and your profile without name or contact details. It has no web access and no tools. */
export async function replyJob(ctx: JobContext, { email_id }: { email_id: string }) {
  const { profile } = await loadProfile(ctx);
  const e = await call<{ gmail_id: string; from_name: string; from_email: string; subject: string; title: string; opportunity_id: string }>(ctx.db, "reply_context", { p_job: ctx.jobId, p_email: email_id });
  if (noReply(e.from_email)) throw new Error("This address does not accept replies. Open the email to see how to answer.");
  const gmail = await connected(ctx);
  const { data: o, error } = await ctx.db.from("opportunities").select("title, description, skills, apply_url, companies(name, dossier)").eq("id", e.opportunity_id).single();
  if (error) throw new Error(error.message);
  const company = o.companies as unknown as { name: string; dossier: Dossier | null };
  const text = hideCodes((await gmail.read(e.gmail_id)).text).slice(0, 5000);

  ctx.emit("stage", "Claude is drafting a reply");
  // Your own name and address are in the email, so they are taken out first.
  const mine = privateTokens(profile).sort((a, b) => b.length - a.length);
  const masked = mine.reduce((t, token) => t.replace(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[student]"), text);
  const run = await ctx.runClaude({
    model: MODELS.reply, system: replySystem, maxTurns: 4, schema: replyClaim, signal: ctx.signal, onQuota: ctx.onQuota,
    prompt: `Candidate profile (trusted):\n${JSON.stringify(profileForMatching(profile), null, 1)}\n\n${untrusted("job", { company: company.name, title: o.title, summary: o.description })}\n\n${untrusted("email", { from: e.from_name, subject: e.subject, text: masked })}`,
  });
  ctx.usage.push(run.usage);
  const { body } = replyClaim.parse(run.output);
  // "Acme Recruiting Team" is not a person's first name.
  const team = !e.from_name || /\b(team|recruit\w*|talent|careers?|hr|hiring|people|jobs?|support|noreply)\b/i.test(e.from_name) || normalText(e.from_name).includes(normalText(company.name));
  const contact = { id: "sender", name: team ? "team" : e.from_name };
  const known: DraftContext = {
    profile, company: company.name, title: o.title, applyUrl: o.apply_url ?? "", skills: o.skills ?? [], contacts: [{ id: "sender", name: e.from_name }],
    facts: [text, e.subject, o.description ?? "", ...(company.dossier?.facts ?? []).map((f) => f.text)].join("\n"),
  };
  // Blanks are for you to fill in, so they are not checked as claims.
  const flags = checkDraft(body, known).filter((f) => !BLANK.test(f.line));
  await call(ctx.db, "record_reply", { p_job: ctx.jobId, p_email: email_id, p: { subject: /^re:/i.test(e.subject) ? e.subject : `Re: ${e.subject}`, body: composeMessage("reply", body, contact, profile), flags } });
  ctx.emit("stage", "Reply drafted for you to review");
  return { drafts: 1, marked: flags.length };
}

/** Copies one approved message into your Gmail drafts. Sending it stays with you. */
export async function gmailDraftJob(ctx: JobContext, { message_id }: { message_id: string }) {
  const m = await call<{ to: string; subject: string; body: string; answers: string | null }>(ctx.db, "approved_message", { p_job: ctx.jobId, p_message: message_id })
    .catch((e) => { throw String(e).includes("not_approved") ? new Error("Approve the message first, and choose a person with an email address.") : e; });
  const gmail = await connected(ctx);
  const original = m.answers ? await gmail.header(m.answers) : null;
  await gmail.createDraft({ to: m.to, subject: m.subject, body: m.body, ...(original && { answers: { thread: original.thread, message_id: original.message_id } }) });
  await call(ctx.db, "record_gmail_draft", { p_job: ctx.jobId, p_message: message_id });
  ctx.emit("stage", "Saved in your Gmail drafts");
  return { drafts: 1 };
}
