"use client";
import { QUESTION_KINDS, REPORT_KINDS, ROUND_KINDS, ROUND_RESULTS, roundName, type RoundResult } from "@fairlead/core";
import { BookOpen, Pencil, X } from "lucide-react";
import Link from "next/link";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { finishRound, requestJob, setRoundStatus } from "@/lib/actions";
import type { RoundRow } from "@/lib/data";
import { stamp, whenLabel } from "@/lib/format";
import { StepRow } from "./job-plan";
import { type Act, useAct } from "./messages";
import { RoundForm } from "./round-form";
import { Bullets, Button, Section, Status, submits, Tag } from "./ui";

const LEVEL = { strong: "You have this", refresh: "Refresh this", learn: "New to you" } as const;

export function RoundSheet({ round, now, profileVersion, onClose }: { round: RoundRow | null; now: string; profileVersion: number | null; onClose: () => void }) {
  return (
    <Dialog.Root open={!!round} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-black/20" />
        <Dialog.Content aria-describedby={undefined} className="animate-panel fixed inset-y-0 right-0 z-40 w-[min(42rem,100vw)] overflow-auto border-l border-line bg-panel shadow-xl">
          {round && <Body key={round.id} round={round} now={now} profileVersion={profileVersion} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Body({ round: r, now, profileVersion }: { round: RoundRow; now: string; profileVersion: number | null }) {
  const [editing, setEditing] = useState(false);
  const [pending, act] = useAct();
  const planned = r.status === "planned";
  const over = r.status === "done" || (planned && !!r.on_date && r.on_date < now);
  const link = /^https:\/\/\S+$/.test(r.place) ? r.place : null;
  const feedback = <Section title="How it went"><Feedback round={r} act={act} pending={pending} /></Section>;
  return (
    <>
      <div className="px-6 py-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Dialog.Title className="text-lg leading-snug font-semibold">{roundName(r)}</Dialog.Title>
            <p className="mt-1 text-muted"><Link href={`/jobs?job=${r.job.id}`} className="underline underline-offset-2 hover:text-ink">{r.job.title}</Link>, {r.job.company}</p>
          </div>
          <Dialog.Close asChild><button type="button" aria-label="Close" className="rounded-md p-1.5 text-muted hover:bg-raised hover:text-ink"><X size={16} /></button></Dialog.Close>
        </div>
        <p className="mt-3 font-medium">{whenLabel(r)}{r.on_date === now && planned && <span className="text-accent"> · Today</span>}</p>
        {r.place && <p className="mt-1 [overflow-wrap:anywhere]">{link ? <a href={link} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">{link.replace(/^https:\/\//, "")}</a> : r.place}</p>}
        {r.notes && <p className="mt-2 leading-relaxed whitespace-pre-line text-muted">{r.notes}</p>}
        {r.name.trim() && r.name !== ROUND_KINDS[r.kind] && <div className="mt-3"><Tag>{ROUND_KINDS[r.kind]}</Tag></div>}
        {editing ? <div className="mt-4"><RoundForm target={{ round: r.id }} round={r} act={act} pending={pending} onDone={() => setEditing(false)} /></div> : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button onClick={() => setEditing(true)}><Pencil size={13} aria-hidden /> Edit</Button>
            {planned && <Button tone="ghost" disabled={pending} onClick={() => act(() => setRoundStatus(r.id, "cancelled"), "Cancelled")}>Cancel round</Button>}
            {!planned && <Button tone="ghost" disabled={pending} onClick={() => act(() => setRoundStatus(r.id, "planned"))}>{r.status === "done" ? "Not finished yet" : "Plan it again"}</Button>}
          </div>
        )}
        {r.status === "cancelled" && <p className="mt-3 text-muted">This round is cancelled.</p>}
      </div>
      {over && feedback}
      <Preparation round={r} act={act} pending={pending} profileVersion={profileVersion} />
      {!over && planned && feedback}
    </>
  );
}

function Preparation({ round: r, act, pending, profileVersion }: { round: RoundRow; act: Act; pending: boolean; profileVersion: number | null }) {
  const p = r.preparation;
  const planned = r.status === "planned";
  if (!p && !planned) return null;
  return (
    <>
      <Section title="Preparation">
        <div className="space-y-4">
          {!p && <p className="text-muted">Claude looks for what others have published about this company’s interviews, then writes practice questions from the posting and your profile. It takes a few minutes.</p>}
          {r.steps.length > 0 && <ul aria-label="Checklist" className="space-y-1.5">{r.steps.map((s) => <StepRow key={s.id} step={s} act={act} pending={pending} />)}</ul>}
          {r.run.error && !r.run.busy && <p className="text-xs text-bad">{r.run.error}</p>}
          {planned && <div className="flex flex-wrap items-center gap-3">
            <Button tone={p ? "plain" : "primary"} disabled={pending || r.run.busy || profileVersion == null} onClick={() => act(() => requestJob({ kind: "prepare", params: { interview_id: r.id } }), "Your Mac is preparing this round")}><BookOpen size={13} aria-hidden /> {r.run.busy ? "Working on your Mac…" : p ? "Prepare again" : "Prepare me"}</Button>
            {p && <span className="text-xs text-muted">Prepared {stamp(p.created_at)}{!p.detail.posting && ", without the full posting"}{profileVersion != null && p.profile_version < profileVersion && <span className="text-warn">, before your latest profile change</span>}</span>}
          </div>}
        </div>
      </Section>
      {p && (
        <>
          <Section title="Published by others">
            <p className="mb-3 text-xs text-muted">Found on public pages, with the source. Your round may be different.</p>
            {(Object.keys(REPORT_KINDS) as (keyof typeof REPORT_KINDS)[]).map((about) => {
              const list = p.detail.reports.filter((x) => x.about === about);
              return list.length > 0 && <div key={about} className="mb-5"><h4 className="mb-1.5 font-medium">{REPORT_KINDS[about]}</h4><ul className="space-y-2.5">{list.map((x) => (
                <li key={x.text} className="grid grid-cols-[1fr_auto] items-baseline gap-3"><span className="leading-relaxed">{x.text}<span className="mt-0.5 block text-xs text-muted">{x.quote ? `“${x.quote}” ` : "From a search summary, not read on the page. Open it to check: "}<a href={x.source_url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">{new URL(x.source_url).hostname.replace(/^www\./, "")}</a></span></span>
                  <Status value={x.status} title={x.status === "verified" ? "The quote was found on the page" : "Not confirmed on the page itself"} /></li>
              ))}</ul></div>;
            })}
            {p.detail.reports.length === 0 && <p>{p.detail.researched ? "Nothing with a source was found about this company’s interviews." : "The search did not finish. Prepare again to retry it."}</p>}
            {p.detail.not_found.length > 0 && <details className="mt-3"><summary className="text-xs text-muted">Looked for and not found</summary><div className="mt-2 text-muted"><Bullets items={p.detail.not_found} /></div></details>}
          </Section>
          <Section title="Practice, suggested by Claude">
            <p className="mb-4 text-xs text-muted">Written from the posting and your profile. These are not questions the company is known to ask.</p>
            <h4 className="mb-1.5 font-medium">Topics</h4>
            <ul className="space-y-2">{p.detail.focus.map((f) => <li key={f.topic} className="grid grid-cols-[1fr_auto] items-baseline gap-3"><span><span className="font-medium">{f.topic}.</span> <span className="leading-relaxed">{f.why}</span></span><span className={f.level === "strong" ? "text-xs text-good" : f.level === "learn" ? "text-xs text-warn" : "text-xs text-muted"}>{LEVEL[f.level]}</span></li>)}</ul>
            {(Object.keys(QUESTION_KINDS) as (keyof typeof QUESTION_KINDS)[]).map((kind) => {
              const list = p.detail.questions.filter((q) => q.kind === kind);
              return list.length > 0 && <div key={kind} className="mt-5"><h4 className="mb-1.5 font-medium">{QUESTION_KINDS[kind]}</h4><ol className="divide-y divide-line">{list.map((q) => (
                <li key={q.question} className="py-2.5"><p className="leading-relaxed">{q.question}</p>
                  <details className="mt-1"><summary className="text-xs text-muted">Hints</summary><div className="mt-2 space-y-2"><p className="text-muted">They want to know: {q.checks}</p><Bullets items={q.hints} />{q.uses && <p className="text-muted">Answer with {q.uses}.</p>}</div></details></li>
              ))}</ol></div>;
            })}
            <h4 className="mt-5 mb-1.5 font-medium">You can ask them</h4>
            <Bullets items={p.detail.ask_them} />
          </Section>
        </>
      )}
    </>
  );
}

function Feedback({ round: r, act, pending }: { round: RoundRow; act: Act; pending: boolean }) {
  const area = (name: "asked" | "went_well" | "to_improve", label: string) => <label className="block space-y-1.5 sm:col-span-2"><span className="text-muted">{label}</span><textarea name={name} rows={3} maxLength={5000} defaultValue={r[name]} className="field resize-y" /></label>;
  const save = (f: FormData) => {
    const text = (key: string) => String(f.get(key) ?? "");
    act(() => finishRound(r.id, {
      result: text("result") as RoundResult, rating: Number(text("rating")) || null, asked: text("asked"), went_well: text("went_well"), to_improve: text("to_improve"),
      weak_topics: text("weak_topics").split(",").map((t) => t.trim()).filter((t, i, all) => t && all.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i),
    }), "Saved");
  };
  return (
    <form onSubmit={submits(save)} className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1.5"><span className="text-muted">Result</span><select name="result" defaultValue={r.result ?? "waiting"} className="field">{Object.entries(ROUND_RESULTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="space-y-1.5"><span className="text-muted">Your own rating</span><select name="rating" defaultValue={r.rating ?? ""} className="field"><option value="">Not rated</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}{n === 1 ? ", poor" : n === 5 ? ", very good" : ""}</option>)}</select></label>
      {area("asked", "What they asked")}
      {area("went_well", "What went well")}
      {area("to_improve", "What to do better")}
      <label className="space-y-1.5 sm:col-span-2"><span className="text-muted">Topics you found hard, separated by commas</span><input name="weak_topics" maxLength={600} defaultValue={r.weak_topics.join(", ")} placeholder="SQL joins, system design" className="field" /></label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><Button type="submit" disabled={pending}>{r.status === "done" ? "Save" : "Save and mark as done"}</Button><span className="text-xs text-muted">Claude uses this when it prepares your next round.</span></div>
    </form>
  );
}
