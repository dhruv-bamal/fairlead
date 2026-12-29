"use client";
import { OLD_POSTING_DAYS, postingAge, ROLE_FAMILIES, STAGES, stageLabel, type EvidenceField, type RoleFamily, type Stage } from "@fairlead/core";
import { ClipboardPaste, ExternalLink, FileText, RefreshCw, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { toast } from "sonner";
import { getHistory, requestJob, updateApplication } from "@/lib/actions";
import type { Job } from "@/lib/data";
import { dayLabel, pay, stamp, today, word } from "@/lib/format";
import { ImportDialog } from "./import-dialog";
import { JobPlanSections } from "./job-plan";
import { ResumeLinks } from "./resume-links";
import { Bullets, Button, Meter, Section, Status, submits, Tag } from "./ui";

const CRITERIA = { skills: "Skills", role_fit: "Role fit", eligibility: "Eligibility", evidence: "Proof of work", preferences: "Preferences" } as const;

export function JobSheet({ job, profileVersion, onClose }: { job: Job | null; profileVersion: number | null; onClose: () => void }) {
  return (
    <Dialog.Root open={!!job} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-black/20" />
        <Dialog.Content aria-describedby={undefined} className="animate-panel fixed inset-y-0 right-0 z-40 w-[min(40rem,100vw)] overflow-auto border-l border-line bg-panel shadow-xl">
          {job && <Body key={job.id} job={job} profileVersion={profileVersion} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Body({ job, profileVersion }: { job: Job; profileVersion: number | null }) {
  const [pending, start] = useTransition();
  const { application: app, match } = job;
  const [pasting, setPasting] = useState(false);
  const [usedId, showUsed] = useOptimistic(app.resume_id);
  const save = (change: Parameters<typeof updateApplication>[1], done?: string) =>
    start(async () => {
      const r = await updateApplication(app.id, change);
      if (!r.ok) toast.error(r.message);
      else if (done) toast.success(done);
    });
  const ask = (kind: "match" | "verify", done: string) =>
    start(async () => {
      const r = await requestJob({ kind, params: { opportunity_ids: [job.id] } });
      if (r.ok) toast.message(done);
      else toast.error(r.message);
    });
  const age = postingAge(job.posted_on, today());
  const stale = match && profileVersion != null && match.profile_version < profileVersion;

  const facts: [string, string | null, EvidenceField | null][] = [
    ["Pay", pay(job), "compensation"],
    ["Location", [job.location, job.work_mode !== "unknown" && word(job.work_mode)].filter(Boolean).join(" · ") || null, "location"],
    ["Experience", job.experience_text ?? (job.experience_min_years != null ? `${job.experience_min_years}+ years` : null), "experience"],
    ["Eligibility", job.eligibility, "eligibility"],
    ["PPO", job.ppo === "unknown" ? null : job.ppo === "yes" ? "Possible" : "No", "ppo"],
    ["Posted", job.posted_on && dayLabel(job.posted_on), "posted_on"],
    ["Deadline", job.deadline_on && dayLabel(job.deadline_on), "deadline_on"],
  ];

  return (
    <>
      <div className="px-6 py-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Dialog.Title className="text-lg leading-snug font-semibold">{job.title}</Dialog.Title>
            <p className="mt-1 text-muted">
              {job.company.website ? <a href={job.company.website} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-ink">{job.company.name}</a> : job.company.name}
              {job.company.basics.stage && ` · ${job.company.basics.stage}`}
            </p>
          </div>
          <Dialog.Close asChild><button type="button" aria-label="Close" className="rounded-md p-1.5 text-muted hover:bg-raised hover:text-ink"><X size={16} /></button></Dialog.Close>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Status value={job.vacancy} title={job.verification_note ?? undefined} />
          <Tag>{ROLE_FAMILIES[job.role_family as RoleFamily] ?? job.role_family}</Tag>
          {job.employment_type !== "unknown" && <Tag>{word(job.employment_type)}</Tag>}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {job.apply_url ? <a href={job.apply_url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-on-accent hover:opacity-90">Open application <ExternalLink size={13} aria-hidden /></a>
            : <Button tone="primary" onClick={() => setPasting(true)}><ClipboardPaste size={13} aria-hidden /> Paste the posting</Button>}
          <label className="flex items-center gap-2"><span className="sr-only">Stage</span>
            <select className="field w-auto" value={app.stage} disabled={pending} onChange={(e) => save({ stage: e.target.value as Stage }, `Moved to ${stageLabel(e.target.value)}`)}>
              {STAGES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {job.apply_url && <Button onClick={() => ask("verify", "Checking on your Mac")} disabled={pending}><RefreshCw size={13} aria-hidden /> Check if open</Button>}
        </div>
        <p className="mt-3 text-xs text-muted">{job.verification_note ?? "Not checked yet"}{job.verified_at && ` · ${stamp(job.verified_at)}`}{!job.apply_url && ". Fairlead knows only the company and role until you paste the posting."}</p>
        {!job.apply_url && <ImportDialog open={pasting} onOpenChange={setPasting} job={job} />}
        {age != null && age > OLD_POSTING_DAYS && <p className="mt-2 text-xs text-warn">Posted {age} days ago. It may be filled or always open, so ask before you spend time on it.</p>}
      </div>

      <Section title={match ? `Match: ${match.score} out of 100` : "Match"}>
        {!match && !job.apply_url && <p className="text-muted">The score needs the posting.</p>}
        {!match && job.apply_url && <p className="text-muted">This job has not been scored. <button type="button" className="text-accent underline" onClick={() => ask("match", "Scoring on your Mac")}>Score it</button></p>}
        {match && (
          <div className="space-y-4">
            {stale && <p className="text-xs text-warn">Scored before your latest profile change. <button type="button" className="underline" onClick={() => ask("match", "Scoring on your Mac")}>Score again</button></p>}
            {match.detail.cap && <p className="text-xs text-bad">Score limited: {match.detail.cap}.</p>}
            <dl className="space-y-2.5">
              {(Object.keys(CRITERIA) as (keyof typeof CRITERIA)[]).map((k) => {
                const part = match.breakdown[k];
                return <div key={k} className="grid grid-cols-[8.5rem_5rem_3.5rem_1fr] items-center gap-3"><dt>{CRITERIA[k]}</dt><dd><Meter value={part.score} max={part.max} label={CRITERIA[k]} /></dd><dd className="text-xs tabular-nums">{part.score}/{part.max}</dd><dd className="text-xs text-muted">{part.why}</dd></div>;
              })}
            </dl>
            <p><strong className="font-semibold">Outlook: {word(match.detail.outlook)}.</strong> {match.detail.outlook_reason} <span className="text-muted">This is a judgement, not a measured probability.</span></p>
            <p><strong className="font-semibold">Best first move: {word(match.detail.best_first_move)}.</strong></p>
            <p><strong className="font-semibold">Eligible: {word(match.detail.eligible)}.</strong> {match.detail.eligibility_note}</p>
          </div>
        )}
      </Section>

      {match && (
        <Section title="Skills and preparation">
          <div className="space-y-4">
            {match.detail.matched_skills.length > 0 && <div><p className="mb-1.5 text-muted">You have</p><div className="flex flex-wrap gap-1.5">{match.detail.matched_skills.map((s) => <Tag key={s}>{s}</Tag>)}</div></div>}
            {match.detail.missing_skills.length > 0 && <div><p className="mb-1.5 text-muted">Missing</p><div className="flex flex-wrap gap-1.5">{match.detail.missing_skills.map((s) => <Tag key={s} className="border-dashed text-warn">{s}</Tag>)}</div></div>}
            {match.detail.strengths.length > 0 && <div><p className="mb-1.5 text-muted">Strengths</p><Bullets items={match.detail.strengths} /></div>}
            {match.detail.weaknesses.length > 0 && <div><p className="mb-1.5 text-muted">Weak points</p><Bullets items={match.detail.weaknesses} /></div>}
            {match.detail.preparation.length > 0 && <div><p className="mb-1.5 text-muted">Before you apply</p><Bullets items={match.detail.preparation} /></div>}
          </div>
        </Section>
      )}

      <JobPlanSections job={job} profileVersion={profileVersion} />

      <Section title="Resume">
        <div className="space-y-3">
          {job.resume ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p><a href={`/resumes?open=${job.resume.id}`} className="underline underline-offset-2">{job.resume.title}</a>, version {job.resume.version}</p>
                <p className="mt-0.5 text-xs text-muted">Recommended: {job.resume.reason.toLowerCase()}{job.resume.stale && <span className="text-warn"> · made before your latest profile change</span>}</p>
              </div>
              <ResumeLinks id={job.resume.id} upload={job.resume.kind === "upload"} />
            </div>
          ) : <p className="text-muted">No resume is saved yet.</p>}
          {job.used && job.used.id !== job.resume?.id && <p className="text-xs text-muted">You applied with <a href={`/resumes?open=${job.used.id}`} className="underline underline-offset-2">{job.used.title}, version {job.used.version}</a>.</p>}
          {job.tailoring.error && !job.tailoring.busy && <p className="text-xs text-bad">{job.tailoring.error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={pending || job.tailoring.busy || !job.apply_url || profileVersion == null} onClick={() => start(async () => { const r = await requestJob({ kind: "resume", params: { opportunity_id: job.id } }); if (r.ok) toast.message("Tailoring on your Mac"); else toast.error(r.message); })}>
              <FileText size={13} aria-hidden /> {job.tailoring.busy ? "Tailoring on your Mac…" : job.resume?.kind === "job" ? "Tailor again" : "Tailor for this job"}
            </Button>
            {job.resume && (
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-(--accent)" checked={usedId === job.resume.id} disabled={pending} onChange={(e) => {
                const resume_id = e.target.checked ? job.resume!.id : null;
                start(async () => {
                  showUsed(resume_id);
                  const r = await updateApplication(app.id, { resume_id });
                  if (!r.ok) toast.error(r.message);
                });
              }} /> I applied with this version</label>
            )}
          </div>
        </div>
      </Section>

      <Section title="The job">
        {job.description && <p className="leading-relaxed">{job.description}</p>}
        {job.company.basics.summary && <p className="mt-3 leading-relaxed text-muted">{job.company.name}: {job.company.basics.summary}</p>}
        <dl className="mt-4 divide-y divide-line">
          {facts.map(([label, value, field]) => {
            const e = field ? job.evidence[field] : undefined;
            return <div key={label} className="grid grid-cols-[6.5rem_1fr_auto] gap-3 py-2"><dt className="text-muted">{label}</dt><dd>{value ?? "–"}{e?.quote && <span className="mt-0.5 block text-xs text-muted">“{e.quote}”</span>}</dd><dd><Status value={e?.status ?? "unavailable"} /></dd></div>;
          })}
        </dl>
        {job.skills.length > 0 && <div className="mt-4 flex flex-wrap gap-1.5">{job.skills.map((s) => <Tag key={s}>{s}</Tag>)}</div>}
      </Section>

      <Section title="Next action">
        <form className="space-y-3" onSubmit={submits((f) => save({ next_action: String(f.get("next_action")).trim() || null, next_action_due: String(f.get("due")) || null, notes: String(f.get("notes")) }, "Saved"))}>
          <div className="flex gap-2">
            <label className="flex-1 space-y-1.5"><span className="text-muted">What</span><input name="next_action" defaultValue={app.next_action ?? ""} maxLength={300} className="field" placeholder="Send follow-up to the recruiter" /></label>
            <label className="space-y-1.5"><span className="text-muted">By</span><input name="due" type="date" defaultValue={app.next_action_due ?? ""} className="field" /></label>
          </div>
          <label className="block space-y-1.5"><span className="text-muted">Notes</span><textarea name="notes" defaultValue={app.notes} rows={4} className="field resize-y" /></label>
          <Button type="submit" disabled={pending}>Save</Button>
        </form>
      </Section>

      <Section title="Sources and history">
        <ul className="space-y-1.5 text-xs">{job.sources.map((s) => <li key={s.url} className="truncate"><a href={s.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">{s.url.replace(/^https:\/\//, "")}</a> <span className="text-muted">seen {stamp(s.seen_at)}</span></li>)}</ul>
        <History job={job} />
      </Section>
    </>
  );
}

function History({ job }: { job: Job }) {
  const { id } = job.application;
  const [events, setEvents] = useState<Awaited<ReturnType<typeof getHistory>> | null>(null);
  useEffect(() => {
    let current = true;
    void getHistory(id).then((e) => current && setEvents(e));
    return () => { current = false; };
    // The job object is new after every refresh, so steps and messages show up here as well.
  }, [id, job]);
  if (!events) return <p className="mt-4 text-xs text-muted">Loading history…</p>;
  return (
    <ol className="mt-4 space-y-1.5 text-xs">
      {events.map((e) => (
        <li key={e.id} className="flex gap-3"><time className="w-32 shrink-0 text-muted">{stamp(e.created_at)}</time>
          <span>{e.kind === "stage" ? `${stageLabel(e.from_stage)} → ${stageLabel(e.to_stage)}` : e.kind === "created" ? "Discovered" : e.kind === "next_action" ? `Next action: ${e.detail || "cleared"}` : e.kind === "resume" ? `Resume used: ${e.detail || "none"}` : e.detail}</span></li>
      ))}
    </ol>
  );
}
