"use client";
import { jobInEmail, MAIL_KINDS, noReply, STAGE_IDS, stageLabel, titleKey, type Stage } from "@fairlead/core";
import { ExternalLink, LoaderCircle, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { addEmailJob, decideEmail, markSpam, requestJob } from "@/lib/actions";
import type { Inbox, InboxEmail } from "@/lib/data";
import { clockLabel, dayLabel, stamp } from "@/lib/format";
import { threadUrl, useGmail } from "./gmail";
import { useAct, type Act } from "./messages";
import { Button, Empty, Page, submits, Tag } from "./ui";

type Jobs = Inbox["jobs"];
const sender = (e: InboxEmail) => e.from_name || e.from_email;

export function InboxView({ inbox }: { inbox: Inbox }) {
  const { emails, jobs, syncing, error } = inbox;
  const state = useGmail();
  const [pending, act] = useAct();
  const review = emails.filter((e) => e.status === "review");
  const rest = emails.filter((e) => e.status === "done" || e.status === "dismissed");
  // Copies of one email are shown once.
  const spam = [...Map.groupBy(emails.filter((e) => e.status === "spam"), (e) => `${e.from_email}\n${e.subject}`).values()];
  const sync = (
    <>
      {state?.last_sync_at && <span className="text-xs text-muted">Last read {stamp(state.last_sync_at)}</span>}
      <Button tone="primary" disabled={pending || syncing || !state?.connected} onClick={() => act(() => requestJob({ kind: "mail", params: {} }))}>
        {syncing ? <LoaderCircle size={14} className="animate-spin" aria-hidden /> : <RefreshCw size={14} aria-hidden />} {syncing ? "Reading email…" : "Sync emails"}
      </Button>
    </>
  );
  return (
    <Page title="Inbox" actions={sync}>
      <div className="mx-auto max-w-3xl space-y-8 p-6">
        {state && !state.connected && (
          <div className="rounded-lg border border-line bg-panel p-4">
            <p className="font-medium">{state.error ? "Gmail needs you to sign in again" : "Gmail is not connected"}</p>
            <p className="mt-1.5 text-muted">Run <code className="rounded bg-raised px-1 py-0.5 text-ink">npm run setup:gmail</code> in the project folder on your Mac. Fairlead can then read your email, create drafts and add a reminder to your own inbox. It cannot send email.</p>
          </div>
        )}
        {error && !syncing && <p role="alert" className="text-bad">The last sync stopped: {error}</p>}
        {review.length > 0 && (
          <section><h2 className="mb-3 font-semibold">Needs your review <span className="font-normal text-muted">{review.length}</span></h2>
            <ul className="space-y-3">{review.map((e) => <li key={e.id}><Review email={e} jobs={jobs} act={act} pending={pending} /></li>)}</ul></section>
        )}
        {state?.connected && review.length === 0 && <Empty title={state.last_sync_at ? "Nothing needs your review" : "No email has been read yet"}>Emails about your applications appear here. Clear ones update the job by themselves, and you can undo that.</Empty>}
        {spam.length > 0 && (
          <section aria-labelledby="spam"><h2 id="spam" className="font-semibold">Likely spam <span className="font-normal text-muted">{spam.length}</span></h2>
            <p className="mt-1 text-xs text-muted">These change nothing and are left out of reminders. The check can be wrong, so look here now and then.</p>
            <ul className="mt-1 divide-y divide-line">{spam.map((copies) => <li key={copies[0]!.id}><Spam copies={copies} act={act} pending={pending} /></li>)}</ul></section>
        )}
        {rest.length > 0 && (
          <section><h2 className="mb-1 font-semibold">Recorded</h2>
            <ul className="divide-y divide-line">{rest.map((e) => <li key={e.id}><Recorded email={e} jobs={jobs} act={act} pending={pending} /></li>)}</ul></section>
        )}
      </div>
    </Page>
  );
}

const Head = ({ email: e }: { email: InboxEmail }) => (
  <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
    <p className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{MAIL_KINDS[e.kind]}</span> <span className="text-muted">from</span> {sender(e)}</p>
    <time className="text-xs text-muted">{stamp(e.received_at)}</time>
  </header>
);
function OpenEmail({ email }: { email: InboxEmail }) {
  const href = threadUrl(useGmail(), email.thread_id);
  return href && <a href={href} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 whitespace-nowrap text-muted hover:bg-raised hover:text-ink">Open in Gmail <ExternalLink size={13} aria-hidden /></a>;
}

function Review({ email: e, jobs, act, pending }: { email: InboxEmail; jobs: Jobs; act: Act; pending: boolean }) {
  const found = jobInEmail(e);
  const saved = jobs.find((j) => j.id === e.application_id);
  // Starts as a new job when an application is confirmed for a role that is not saved.
  const [adding, setAdding] = useState(e.kind === "confirmation" && !!found.company && !!found.title && (!saved || titleKey(saved.title) !== titleKey(found.title)));
  const save = (f: FormData) => {
    const text = (name: string) => String(f.get(name) ?? "");
    const stage = (text("stage") || null) as Stage | null;
    act(() => (adding ? addEmailJob(e.id, { company: text("company"), title: text("title") }, stage) : decideEmail(e.id, "confirm", text("job") || null, stage)), adding ? "Job added" : "Recorded");
  };
  return (
    <article aria-label={`${MAIL_KINDS[e.kind]} from ${sender(e)}`} className="rounded-lg border border-line bg-panel p-4">
      <Head email={e} />
      <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">{e.subject}{e.from_name && ` (${e.from_email})`}</p>
      <p className="mt-2.5">{e.summary}</p>
      {e.quote && <blockquote className="mt-2 border-l-2 border-line pl-3 text-muted [overflow-wrap:anywhere]">“{e.quote}”</blockquote>}
      {e.reasons.length > 0 && <ul aria-label="Why this needs your review" className="mt-3 list-disc space-y-0.5 pl-4 text-xs text-warn">{e.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      <form className="mt-3.5 grid gap-3 sm:grid-cols-2" onSubmit={submits(save)}>
        {adding ? <>
          <label className="space-y-1.5"><span className="text-muted">Company</span><input name="company" required minLength={2} maxLength={120} defaultValue={found.company} className="field" /></label>
          <label className="space-y-1.5"><span className="text-muted">Role</span><input name="title" required minLength={2} maxLength={200} defaultValue={found.title} className="field" /></label>
        </> : <label className="space-y-1.5"><span className="text-muted">Job</span>
          <select name="job" required defaultValue={e.application_id ?? ""} className="field"><option value="">Choose a job</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.company}, {j.title}</option>)}</select></label>}
        <label className="space-y-1.5"><span className="text-muted">{adding ? "Stage" : "Move it to"}</span>
          <select key={String(adding)} name="stage" defaultValue={e.proposed_stage ?? (adding ? "applied" : "")} className="field">{!adding && <option value="">Leave it where it is</option>}{STAGE_IDS.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}</select></label>
        {(e.kind === "interview" || e.kind === "assessment") && <p className="text-xs text-muted sm:col-span-2">Confirming adds it to Interviews{e.event_on ? ` for ${dayLabel(e.event_on)}${e.event_time ? `, ${clockLabel(e.event_time)}` : ""}` : " without a date"}.{e.event_words && ` The email says “${e.event_words}”.`}{!e.event_on && " Set the date there."}</p>}
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <Button type="submit" tone="primary" disabled={pending}>{adding ? "Add job" : "Confirm"}</Button>
          <Button disabled={pending} onClick={() => setAdding(!adding)}>{adding ? "Choose a saved job" : "Add as a new job"}</Button>
          <Button disabled={pending} onClick={() => act(() => decideEmail(e.id, "dismiss", null, null))}>Dismiss</Button>
          <Button disabled={pending} onClick={() => act(() => markSpam(e.id, true), "Moved to likely spam")}>Spam</Button>
          <OpenEmail email={e} />
        </div>
      </form>
    </article>
  );
}

function Spam({ copies, act, pending }: { copies: InboxEmail[]; act: Act; pending: boolean }) {
  const e = copies[0]!;
  return (
    <article aria-label={`Likely spam from ${sender(e)}`} className="py-3.5">
      <Head email={e} />
      <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">{e.subject}{e.from_name && ` (${e.from_email})`}{copies.length > 1 && `, ${copies.length} copies`}</p>
      <ul aria-label="Why this looks like spam" className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-warn">{(e.spam_signs?.length ? e.spam_signs : ["You marked this sender as spam"]).map((s) => <li key={s}>{s}</li>)}</ul>
      <div className="mt-2 -ml-2.5 flex flex-wrap items-center gap-1">
        <Button tone="ghost" disabled={pending} onClick={() => act(() => markSpam(e.id, false), "Moved to your review list")}>Not spam</Button>
        <OpenEmail email={e} />
      </div>
    </article>
  );
}

function Recorded({ email: e, jobs, act, pending }: { email: InboxEmail; jobs: Jobs; act: Act; pending: boolean }) {
  const job = jobs.find((j) => j.id === e.application_id);
  const done = e.status === "done";
  return (
    <article aria-label={`${MAIL_KINDS[e.kind]} from ${sender(e)}`} className="py-3.5">
      <Head email={e} />
      <p className="mt-1">{e.summary}</p>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        {done ? <>
          {job && <Link href={`/jobs?job=${job.opportunity_id}`} className="underline underline-offset-2">{job.title}, {job.company}</Link>}
          {e.from_stage && e.to_stage && <Tag className="text-ink">{stageLabel(e.from_stage)} → {stageLabel(e.to_stage)}</Tag>}
          <span>{e.decided_by === "worker" ? "Recorded automatically" : e.added_job ? "Added as a new job by you" : "Confirmed by you"}</span>
        </> : "Dismissed"}
      </p>
      {e.reply.error && <p role="alert" className="mt-1.5 text-xs text-bad">No reply was drafted: {e.reply.error}</p>}
      <div className="mt-2 -ml-2.5 flex flex-wrap items-center gap-1">
        <Button tone="ghost" disabled={pending} onClick={() => act(() => decideEmail(e.id, "undo", null, null))}>{done ? "Undo" : "Review again"}</Button>
        {done && e.kind !== "confirmation" && !noReply(e.from_email) && (e.reply.drafted
          ? <Link href="/outreach" className="rounded-md px-2.5 py-1.5 text-muted hover:bg-raised hover:text-ink">See the reply draft</Link>
          : <Button tone="ghost" disabled={pending || e.reply.busy} onClick={() => act(() => requestJob({ kind: "reply", params: { email_id: e.id } }))}>{e.reply.busy ? "Drafting on your Mac…" : "Draft a reply"}</Button>)}
        <OpenEmail email={e} />
      </div>
    </article>
  );
}
