"use client";
import { ENOUGH_ROUNDS, performance, ROUND_KINDS, ROUND_RESULTS, roundName } from "@fairlead/core";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { RoundRow } from "@/lib/data";
import { clockLabel, weekdayLabel } from "@/lib/format";
import { useAct } from "./messages";
import { RoundForm } from "./round-form";
import { RoundSheet } from "./round-sheet";
import { Button, Empty, Page } from "./ui";

export function InterviewsView({ rounds, jobs, now, profileVersion, selected }: { rounds: RoundRow[]; jobs: { id: string; label: string }[]; now: string; profileVersion: number | null; selected: string | null }) {
  const router = useRouter();
  const [day, setDay] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [pending, act] = useAct();
  const open = (id: string | null) => router.replace(id ? `/interviews?round=${id}` : "/interviews", { scroll: false });
  const shown = rounds.filter((r) => !day || r.on_date === day);
  const planned = shown.filter((r) => r.status === "planned");
  const groups: [string, RoundRow[]][] = [
    ["Write down how it went", planned.filter((r) => r.on_date && r.on_date < now)],
    ["Upcoming", planned.filter((r) => r.on_date && r.on_date >= now)],
    ["No date yet", planned.filter((r) => !r.on_date)],
    ["Finished", shown.filter((r) => r.status === "done").reverse()],
    ["Cancelled", shown.filter((r) => r.status === "cancelled").reverse()],
  ];
  return (
    <Page title="Interviews" actions={<Button tone="primary" onClick={() => setAdding(true)} disabled={!jobs.length}><Plus size={14} aria-hidden /> Add a round</Button>}>
      <div className="mx-auto grid max-w-5xl items-start gap-8 p-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="min-w-0 space-y-7">
          {adding && <section aria-label="New round" className="rounded-lg border border-line bg-panel p-4"><RoundForm jobs={jobs} act={act} pending={pending} onDone={(id) => { setAdding(false); if (id) open(id); }} /></section>}
          {rounds.length === 0 && !adding && <Empty title="No interviews or tests yet">They appear here when you confirm an invitation in your inbox, or when you add one yourself.</Empty>}
          {day && <p>{weekdayLabel(day)} <button type="button" onClick={() => setDay(null)} className="ml-2 text-xs text-muted underline underline-offset-2">Show all</button></p>}
          {groups.filter(([, list]) => list.length).map(([title, list]) => (
            <section key={title}>
              <h2 className="mb-2 font-semibold">{title} <span className="font-normal text-muted">{list.length}</span></h2>
              <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">{list.map((r) => <li key={r.id}><RoundLine round={r} onOpen={() => open(r.id)} /></li>)}</ul>
            </section>
          ))}
        </div>
        <div className="space-y-7">
          <Month rounds={rounds} now={now} day={day} onPick={setDay} />
          <Progress rounds={rounds} />
        </div>
      </div>
      <RoundSheet round={rounds.find((r) => r.id === selected) ?? null} now={now} profileVersion={profileVersion} onClose={() => open(null)} />
    </Page>
  );
}

function RoundLine({ round: r, onOpen }: { round: RoundRow; onOpen: () => void }) {
  const state = r.status === "done" ? ROUND_RESULTS[r.result!] : r.status === "cancelled" ? "" : r.run.busy ? "Preparing…" : r.preparation ? "Prepared" : "Not prepared";
  return (
    <button type="button" onClick={onOpen} className="grid w-full grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-1 sm:grid-cols-[7.5rem_minmax(0,1fr)_auto] px-4 py-3 text-left hover:bg-raised">
      <span>{r.on_date ? <>{weekdayLabel(r.on_date)}<span className="mt-0.5 block text-xs text-muted">{r.at_time ? `${r.kind === "assessment" ? "by " : ""}${clockLabel(r.at_time)}` : r.kind === "assessment" ? "last day" : "no time yet"}</span></> : <span className="text-muted">No date</span>}</span>
      <span className="min-w-0"><span className="block truncate font-medium">{roundName(r)}</span><span className="mt-0.5 block truncate text-xs text-muted">{r.job.company}, {r.job.title}</span></span>
      <span className={clsx("col-start-2 text-xs sm:col-start-auto", r.result === "passed" || (r.status === "planned" && r.preparation) ? "text-good" : "text-muted")}>{state}</span>
    </button>
  );
}

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
function Month({ rounds, now, day, onPick }: { rounds: RoundRow[]; now: string; day: string | null; onPick: (day: string | null) => void }) {
  const [shift, setShift] = useState(0);
  const first = new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 + shift, 1));
  const [year, month] = [first.getUTCFullYear(), first.getUTCMonth()];
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const byDay = Map.groupBy(rounds.filter((r) => r.on_date && r.status !== "cancelled"), (r) => r.on_date!);
  const name = first.toLocaleDateString("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });
  const arrow = "rounded-md p-1.5 text-muted hover:bg-raised hover:text-ink";
  return (
    <section aria-label="Calendar" className="rounded-lg border border-line bg-panel p-3">
      <div className="mb-2 flex items-center justify-between"><h2 aria-live="polite" className="pl-1.5 font-semibold">{name}</h2>
        <span className="flex"><button type="button" aria-label="Previous month" className={arrow} onClick={() => setShift(shift - 1)}><ChevronLeft size={15} /></button><button type="button" aria-label="Next month" className={arrow} onClick={() => setShift(shift + 1)}><ChevronRight size={15} /></button></span></div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-xs tabular-nums">
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => <span key={d} aria-hidden className="py-1 text-muted">{d}</span>)}
        {Array.from({ length: days }, (_, i) => {
          const date = iso(year, month, i + 1);
          const list = byDay.get(date);
          const style = i === 0 ? { gridColumnStart: ((first.getUTCDay() + 6) % 7) + 1 } : undefined;
          const base = clsx("grid h-8 place-items-center rounded-md", date === now && "ring-1 ring-ink ring-inset");
          if (!list) return <span key={date} style={style} aria-current={date === now ? "date" : undefined} className={base}>{i + 1}</span>;
          const ahead = list.some((r) => r.status === "planned");
          return <button key={date} type="button" style={style} aria-pressed={day === date} aria-current={date === now ? "date" : undefined} aria-label={`${weekdayLabel(date)}, ${list.length} ${list.length === 1 ? "round" : "rounds"}`} title={list.map((r) => `${roundName(r)}, ${r.job.company}`).join("\n")} onClick={() => onPick(day === date ? null : date)}
            className={clsx(base, "font-semibold hover:opacity-80", ahead ? "bg-accent text-on-accent" : "bg-track", day === date && "outline-2 outline-offset-1 outline-accent")}>{i + 1}</button>;
        })}
      </div>
    </section>
  );
}

/** Counts of what you recorded. Nothing here is estimated. */
function Progress({ rounds }: { rounds: RoundRow[] }) {
  const p = performance(rounds.filter((r) => r.status === "done"));
  return (
    <section aria-label="How you are doing">
      <h2 className="mb-2 font-semibold">How you are doing</h2>
      {!p.enough ? <p className="text-muted">{p.done} of {ENOUGH_ROUNDS} finished rounds. Patterns from fewer would be guesses.</p> : (
        <div className="space-y-4">
          <dl className="space-y-2">{p.kinds.map((k) => <div key={k.kind}><dt>{ROUND_KINDS[k.kind]}</dt><dd className="text-xs text-muted">{k.decided ? `${k.passed} of ${k.decided} passed` : `${k.done} done, no result yet`}{k.rating != null && `, your average rating ${k.rating} of 5`}</dd></div>)}</dl>
          {p.topics.length > 0 && <div><h3 className="mb-1.5 text-muted">Hard topics</h3><ul className="space-y-1">{p.topics.map(([topic, n]) => <li key={topic} className="flex justify-between gap-3"><span>{topic}</span><span className="text-xs text-muted">{n} {n === 1 ? "round" : "rounds"}</span></li>)}</ul></div>}
        </div>
      )}
    </section>
  );
}
