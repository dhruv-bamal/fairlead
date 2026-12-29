"use client";
import clsx from "clsx";
import { Ban, Briefcase, Check, ClipboardPaste, Copy, ExternalLink, Gauge, Globe, LoaderCircle, Search, ShieldCheck, Sparkles, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { toast } from "sonner";
import { cancelJob, requestJob } from "@/lib/actions";
import type { Agent, AgentEvent } from "@/lib/data";
import { JOB_NAMES, stamp, timeLabel } from "@/lib/format";
import { browserDb } from "@/lib/supabase-browser";
import { ImportDialog } from "./import-dialog";
import { Button } from "./ui";

const ICONS: Record<string, typeof Check> = {
  stage: Sparkles, search: Search, fetch: Globe, board: Briefcase, found: Check, duplicate: Copy, rejected: Ban,
  verify: ShieldCheck, match: Gauge, quota: TriangleAlert, error: TriangleAlert,
};
const PREFIX: Record<string, string> = { search: "Searching: ", fetch: "Reading " };

const tick = (notify: () => void) => {
  const id = setInterval(notify, 15_000);
  return () => clearInterval(id);
};
/** Current time to the nearest 15 seconds; zero while rendering on the server. */
const useClock = () => useSyncExternalStore(tick, () => Math.floor(Date.now() / 15_000) * 15_000, () => 0);

export function SearchPanel({ agent }: { agent: Agent }) {
  const { latest, worker } = agent;
  const now = useClock();
  const [pending, start] = useTransition();
  const [importing, setImporting] = useState(false);
  const active = latest?.status === "queued" || latest?.status === "running";
  const online = !!worker && now > 0 && now - Date.parse(worker.last_seen_at) < 130_000;
  const ready = online && worker.claude_ready;

  const search = () =>
    start(async () => {
      const result = await requestJob({ kind: "discover", params: { target: 10 } });
      if (!result.ok) toast.error(result.message);
      else if (!ready) toast.message("Search saved. It starts when your Mac worker is ready.");
    });

  return (
    <section aria-label="Job search" className="rounded-lg border border-line bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="flex items-center gap-2" suppressHydrationWarning>
            <span className={clsx("size-2 rounded-full", ready ? "bg-good" : "bg-warn")} aria-hidden />
            {now === 0 ? "Checking your Mac…" : ready ? "Your Mac is ready" : online ? (worker.detail ?? "Claude needs attention on your Mac") : "Your Mac is offline"}
          </p>
          <p className="mt-1 text-xs text-muted">
            {ready || now === 0 ? "Finds up to 10 new jobs and checks each one is open." : online ? "Everything except research still works." : "A search you start now runs when your Mac wakes up, within 24 hours."}
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setImporting(true)}><ClipboardPaste size={14} aria-hidden /> Paste a job</Button>
          {active && <Button onClick={() => start(async () => void (await cancelJob(latest.id)))} disabled={pending}>Stop</Button>}
          {/* Another kind of run, such as reading email, does not block a search. It waits its turn. */}
          {!(active && latest.kind === "discover") && (
            <Button tone="primary" onClick={search} disabled={pending || agent.profileVersion == null} title={agent.profileVersion == null ? "Add your profile first" : undefined}><Search size={14} aria-hidden /> Search jobs</Button>
          )}
        </div>
      </div>
      {latest && <Activity key={latest.id} agent={agent} active={active} />}
      <ImportDialog open={importing} onOpenChange={setImporting} />
    </section>
  );
}

function Activity({ agent, active }: { agent: Agent; active: boolean }) {
  const job = agent.latest!;
  const [live, setLive] = useState<AgentEvent[]>([]);
  const [open, setOpen] = useState(active);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (!active) return;
    const db = browserDb();
    const channel = db
      .channel(`events-${job.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "agent_events", filter: `job_id=eq.${job.id}` }, (m) => setLive((l) => [...l, m.new as AgentEvent]))
      .subscribe();
    return () => void db.removeChannel(channel);
  }, [active, job.id]);

  const events = [...new Map([...agent.events, ...live].map((e) => [e.id, e])).values()].sort((a, b) => a.id - b.id);
  useEffect(() => {
    if (active && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [active, events.length]);

  const found = Number(job.summary.found ?? events.filter((e) => e.kind === "found").length);
  const last = events.findLast((e) => e.kind === "stage")?.message;
  const headline = {
    queued: "Waiting for your Mac",
    running: last ?? "Starting",
    succeeded: job.kind === "discover" || job.kind === "import" ? `Found ${found} new ${found === 1 ? "job" : "jobs"}` : `${JOB_NAMES[job.kind] ?? "Run"}: ${last ?? "finished"}`,
    failed: job.error ?? "The run stopped early",
    cancelled: job.error ?? "Stopped",
  }[job.status];

  return (
    <div className="border-t border-line">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-raised">
        {active && <LoaderCircle size={14} className="shrink-0 animate-spin text-accent" aria-hidden />}
        <span className={clsx("min-w-0 flex-1 truncate", job.status === "failed" && "text-bad")} aria-live="polite">{headline}</span>
        <span className="text-xs text-muted">{stamp(job.requested_at)} · {events.length} steps · {open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <ol ref={list} className="max-h-72 overflow-auto px-4 pb-3 text-xs">
          {events.length === 0 && <li className="py-1 text-muted">Nothing has happened yet.</li>}
          {events.map((e) => {
            const Icon = ICONS[e.kind] ?? Sparkles;
            return (
              <li key={e.id} className="flex items-baseline gap-2 py-1">
                <time className="shrink-0 text-muted tabular-nums">{timeLabel(e.created_at)}</time>
                <Icon size={12} aria-hidden className={clsx("shrink-0 translate-y-0.5", e.kind === "found" ? "text-good" : e.kind === "error" || e.kind === "quota" ? "text-bad" : "text-muted")} />
                <span className={clsx("min-w-0 break-words", e.kind === "stage" && "font-medium")}>{PREFIX[e.kind]}{e.message}</span>
                {e.url && <a href={e.url} target="_blank" rel="noreferrer noopener" aria-label="Open source" className="text-muted hover:text-ink"><ExternalLink size={11} /></a>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
