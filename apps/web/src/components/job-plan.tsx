"use client";
import { TOPICS, type Topic } from "@fairlead/core";
import clsx from "clsx";
import { ListChecks, Search, X } from "lucide-react";
import { useCallback, useEffect, useOptimistic, useState } from "react";
import { addTask, getPlan, preparePlan, updateTask } from "@/lib/actions";
import type { Job, JobPlan, Step } from "@/lib/data";
import { dayLabel, stamp, today, word } from "@/lib/format";
import { DocumentsSection, RoundsSection } from "./job-rounds";
import { type Act, NewContact, NewMessage, People, Thread, useAct } from "./messages";
import { Bullets, Button, Section, Status } from "./ui";

/** How to apply: the plan, the messages, and what is known about the company. */
export function JobPlanSections({ job, profileVersion }: { job: Job; profileVersion: number | null }) {
  const [plan, setPlan] = useState<JobPlan | null>(null);
  const [failed, setFailed] = useState(false);
  const app = job.application.id;
  const load = useCallback(() => getPlan(job.id, app).then((p) => { setPlan(p); setFailed(false); }, () => setFailed(true)), [job.id, app]);
  // The job object is new after every refresh, so changes made on the Mac show up here too.
  useEffect(() => { void load(); }, [load, job]);
  const [pending, act] = useAct(load);

  if (!plan) return <Section title="Application plan"><p className="text-muted">{failed ? <>The plan could not be loaded. <button type="button" className="underline" onClick={() => void load()}>Try again</button></> : "Loading…"}</p></Section>;
  const { strategy, steps, messages, contacts, dossier, run } = plan;
  const blocked = pending || run.busy || job.vacancy === "closed" || !job.apply_url || profileVersion == null;
  const ask = (kind: "strategy" | "dossier") => act(() => preparePlan(app, job.id, kind), kind === "strategy" ? "Your Mac is preparing the plan" : "Your Mac is researching the company");
  const threads = messages.filter((m) => !m.parent_id).map((m) => [m, ...messages.filter((x) => x.parent_id === m.id)]);
  const topics = (Object.keys(TOPICS) as Topic[]).flatMap((t) => { const facts = dossier?.facts.filter((f) => f.topic === t) ?? [], unsure = dossier?.unconfirmed?.filter((u) => u.topic === t) ?? []; return facts.length || unsure.length ? [[t, facts, unsure] as const] : []; });

  const rounds = <RoundsSection application={app} rounds={plan.rounds} act={act} pending={pending} />;

  return (
    <>
      {plan.rounds.length > 0 && rounds}
      <Section title="Application plan">
        <div className="space-y-4">
          {strategy ? (
            <>
              <p className="leading-relaxed">{strategy.detail.summary}</p>
              <ol className="space-y-2">{strategy.detail.routes.map((r, i) => <li key={r.route} className="grid grid-cols-[1.25rem_1fr] gap-1.5"><span className="text-muted tabular-nums">{i + 1}.</span><span><span className="font-medium">{word(r.route)}.</span> {r.why}</span></li>)}</ol>
              {strategy.detail.risks.length > 0 && <div><p className="mb-1.5 text-muted">Know before you apply</p><Bullets items={strategy.detail.risks} /></div>}
            </>
          ) : <p className="text-muted">{job.vacancy === "closed" ? "This job has closed, so there is nothing to plan." : !job.apply_url ? "Paste the posting first, so Claude knows what the job asks for." : "Claude researches the company, picks the best way in, and writes a checklist and message drafts. You send everything yourself."}</p>}
          {steps.length > 0 && <ul aria-label="Checklist" className="space-y-1.5">{steps.map((s) => <StepRow key={s.id} step={s} act={act} pending={pending} />)}</ul>}
          {(strategy || steps.length > 0) && <NewStep application={app} act={act} pending={pending} />}
          {run.error && !run.busy && <p className="text-xs text-bad">{run.error}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button tone={strategy ? "plain" : "primary"} disabled={blocked} onClick={() => ask("strategy")}><ListChecks size={13} aria-hidden /> {run.busy ? "Working on your Mac…" : strategy ? "Plan again" : job.application.stage === "discovered" ? "Shortlist and prepare" : "Prepare application"}</Button>
            {strategy && <span className="text-xs text-muted">Planned {stamp(strategy.created_at)}{!strategy.detail.researched && ", without company research"}{profileVersion != null && strategy.profile_version < profileVersion && <span className="text-warn">, before your latest profile change</span>}</span>}
          </div>
          {strategy && <p className="text-xs text-muted">Planning again keeps finished steps, messages you edited or approved, and everything you added.</p>}
        </div>
      </Section>

      {(strategy || threads.length > 0 || contacts.length > 0) && (
        <Section title="Messages">
          <div className="space-y-4">
            {threads.map((t) => <Thread key={t[0]!.id} messages={t} contacts={contacts} act={act} pending={pending} />)}
            <NewMessage application={app} contacts={contacts} act={act} pending={pending} />
          </div>
        </Section>
      )}

      {(dossier || contacts.length > 0) && (
        <Section title="Company research">
          <div className="space-y-5">
            {topics.map(([topic, facts, unsure]) => (
              <div key={topic}>
                <h4 className="mb-1.5 font-medium">{TOPICS[topic]}</h4>
                {topic === "reviews" && <p className="mb-2 text-xs text-muted">Personal opinions, not facts. A few reviews may not be typical.</p>}
                <ul className="space-y-2.5">{facts.map((f) => (
                  <li key={f.text} className="grid grid-cols-[1fr_auto] items-baseline gap-3"><span className="leading-relaxed">{f.text}<span className="mt-0.5 block text-xs text-muted">{f.quote && `“${f.quote}” `}<a href={f.source_url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">{new URL(f.source_url).hostname.replace(/^www\./, "")}</a></span></span>
                    {topic === "reviews" ? <span className="text-xs text-muted">Opinion</span> : <Status value={f.status} title={f.status === "verified" ? "The quote was found on the page" : "Not confirmed on the page itself"} />}</li>
                ))}</ul>
                {unsure.map((u) => <p key={u.source_url} className="mt-2 text-xs text-warn">{topic === "reviews" ? "An opinion" : "A possible warning"} on <a href={u.source_url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">{new URL(u.source_url).hostname.replace(/^www\./, "")}</a> could not be confirmed. Read it yourself before you decide.</p>)}
              </div>
            ))}
            {dossier && dossier.not_found.length > 0 && <div><h4 className="mb-1.5 font-medium">Not found</h4><div className="text-muted"><Bullets items={dossier.not_found} /></div></div>}
            <div><h4 className="font-medium">People</h4>
              {contacts.length > 0 ? <People contacts={contacts} act={act} pending={pending} /> : <p className="my-2 text-muted">Nobody was found on public pages.</p>}
              <NewContact company={plan.company_id} act={act} pending={pending} /></div>
            <div className="flex flex-wrap items-center gap-3"><Button disabled={blocked} onClick={() => ask("dossier")}><Search size={13} aria-hidden /> {dossier ? "Research again" : "Research company"}</Button>
              {plan.dossier_at && <span className="text-xs text-muted">Researched {stamp(plan.dossier_at)}{!!dossier?.dropped && `. ${dossier.dropped} ${dossier.dropped === 1 ? "claim" : "claims"} left out because no source supported ${dossier.dropped === 1 ? "it" : "them"}`}</span>}</div>
          </div>
        </Section>
      )}
      {plan.rounds.length === 0 && rounds}
      <DocumentsSection application={app} documents={plan.documents} act={act} pending={pending} />
    </>
  );
}

export function StepRow({ step, act, pending }: { step: Step; act: Act; pending: boolean }) {
  const [done, setDone] = useOptimistic(!!step.done_at);
  const late = !done && !!step.due_on && step.due_on < today();
  return (
    <li className="group flex items-start gap-2.5">
      <label className="flex min-w-0 flex-1 items-start gap-2.5"><input type="checkbox" checked={done} disabled={pending} className="mt-1 accent-(--accent)" onChange={(e) => { const next = e.target.checked; act(async () => { setDone(next); return updateTask(step.id, next ? "done" : "reopen"); }); }} />
        <span className={clsx("leading-relaxed", done && "text-muted line-through")}>{step.text}</span></label>
      {step.due_on && <span className={clsx("mt-0.5 text-xs whitespace-nowrap", late ? "text-bad" : "text-muted")}>{late && "Overdue: "}{dayLabel(step.due_on)}</span>}
      <button type="button" aria-label={`Remove step: ${step.text}`} disabled={pending} onClick={() => act(() => updateTask(step.id, "dismiss"))} className="mt-0.5 rounded p-0.5 text-muted hover:bg-raised hover:text-ink"><X size={12} /></button>
    </li>
  );
}

function NewStep({ application, act, pending }: { application: string; act: Act; pending: boolean }) {
  return (
    <form className="flex gap-2" action={(f) => act(() => addTask(application, String(f.get("text")), String(f.get("due")) || null))}>
      <label className="flex-1"><span className="sr-only">New step</span><input name="text" required maxLength={300} placeholder="Add a step" className="field" /></label>
      <label><span className="sr-only">Due</span><input name="due" type="date" className="field" /></label>
      <Button type="submit" disabled={pending}>Add</Button>
    </form>
  );
}
