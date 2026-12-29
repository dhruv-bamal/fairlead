"use client";
import { OLD_POSTING_DAYS, postingAge, ROLE_FAMILIES, stageLabel, type RoleFamily } from "@fairlead/core";
import { Search } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { requestJob } from "@/lib/actions";
import type { Job } from "@/lib/data";
import { dayLabel, monthlyInr, pay, today, word } from "@/lib/format";
import { JobSheet } from "./job-sheet";
import { Button, Empty, Score, Status, Tag } from "./ui";

const VIEWS: Record<string, [string, (j: Job) => boolean]> = {
  all: ["All", () => true],
  fresh: ["To review", (j) => j.application.stage === "discovered" && j.vacancy !== "closed"],
  shortlisted: ["Shortlisted", (j) => ["shortlisted", "preparing"].includes(j.application.stage)],
  applied: ["In progress", (j) => !["discovered", "shortlisted", "preparing", "rejected", "withdrawn", "offer_declined"].includes(j.application.stage)],
  rejected: ["Rejected", (j) => ["rejected", "withdrawn", "offer_declined"].includes(j.application.stage)],
  expired: ["Expired", (j) => j.vacancy === "closed" || (!!j.deadline_on && j.deadline_on < today())],
};
const daysAgo = (n: number) => today(new Date(Date.now() - n * 86_400_000));

const FILTERS = {
  role: ["Role", Object.entries(ROLE_FAMILIES), (j: Job, v: string) => j.role_family === v],
  type: ["Type", [["internship", "Internship"], ["full_time", "Full-time"], ["contract", "Contract"]], (j: Job, v: string) => j.employment_type === v],
  mode: ["Work mode", [["onsite", "On-site"], ["hybrid", "Hybrid"], ["remote", "Remote"]], (j: Job, v: string) => j.work_mode === v],
  place: ["Location", [["ncr", "Delhi NCR"], ["bengaluru", "Bengaluru"], ["remote", "Remote"], ["other", "Elsewhere"]], (j: Job, v: string) => place(j) === v],
  pay: ["Pay", [["25", "₹25k+/mo"], ["50", "₹50k+/mo"], ["67", "₹8 LPA+"], ["125", "₹15 LPA+"], ["none", "Not stated"]], (j: Job, v: string) => { const m = monthlyInr(j); return v === "none" ? m == null : m != null && m >= Number(v) * 1000 - 400; }],
  exp: ["Experience", [["0", "No experience"], ["1", "Up to 1 year"], ["none", "Not stated"]], (j: Job, v: string) => (v === "none" ? j.experience_min_years == null : j.experience_min_years != null && j.experience_min_years <= Number(v))],
  ppo: ["PPO", [["yes", "Possible"], ["unknown", "Not stated"]], (j: Job, v: string) => j.ppo === v],
  posted: ["Posted", [["7", "Last 7 days"], ["30", "Last 30 days"], ["none", "Not stated"]], (j: Job, v: string) => (v === "none" ? !j.posted_on : !!j.posted_on && j.posted_on >= daysAgo(Number(v)))],
} as const satisfies Record<string, readonly [string, readonly (readonly [string, string])[], (j: Job, v: string) => boolean]>;
type FilterId = keyof typeof FILTERS;

function place(j: Job) {
  const l = (j.location ?? "").toLowerCase();
  if (/gurugram|gurgaon|noida|delhi|ncr|ghaziabad|faridabad/.test(l)) return "ncr";
  if (/bengaluru|bangalore/.test(l)) return "bengaluru";
  if (j.work_mode === "remote" || l.includes("remote")) return "remote";
  return "other";
}

export function useJobParam() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("job", id);
    else next.delete("job");
    router.replace(`${path}${next.size ? `?${next}` : ""}`, { scroll: false });
  };
  return [params.get("job"), open] as const;
}

export function JobsView({ jobs, profileVersion }: { jobs: Job[]; profileVersion: number | null }) {
  const [view, setView] = useState("all");
  const [filters, setFilters] = useState<Partial<Record<FilterId, string>>>({});
  const [text, setText] = useState("");
  const [selected, open] = useJobParam();
  const [pending, start] = useTransition();

  const shown = useMemo(() => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return jobs.filter(
      (j) =>
        VIEWS[view]![1](j) &&
        (Object.entries(filters) as [FilterId, string][]).every(([id, v]) => !v || FILTERS[id][2](j, v)) &&
        words.every((w) => `${j.title} ${j.company.name} ${j.location} ${j.skills.join(" ")}`.toLowerCase().includes(w)),
    );
  }, [jobs, view, filters, text]);
  const unscored = jobs.filter((j) => j.apply_url && j.vacancy !== "closed" && VIEWS.fresh![1](j) && (!j.match || (profileVersion != null && j.match.profile_version < profileVersion))).slice(0, 15);
  const filtered = !!text || Object.values(filters).some(Boolean);

  return (
    <div className="p-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="View" className="flex flex-wrap gap-1">
          {Object.entries(VIEWS).map(([id, [label, test]]) => (
            <Button key={id} tone={view === id ? "plain" : "ghost"} aria-pressed={view === id} onClick={() => setView(id)}>{label} <span className="text-xs text-muted tabular-nums">{jobs.filter(test).length}</span></Button>
          ))}
        </div>
        {unscored.length > 0 && (
          <Button disabled={pending} onClick={() => start(async () => { const r = await requestJob({ kind: "match", params: { opportunity_ids: unscored.map((j) => j.id) } }); if (r.ok) toast.message("Scoring on your Mac"); else toast.error(r.message); })}>Score {unscored.length} {unscored.length === 1 ? "job" : "jobs"}</Button>
        )}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <label className="relative"><span className="sr-only">Search saved jobs</span><Search size={14} aria-hidden className="absolute top-2.5 left-2.5 text-muted" /><input value={text} onChange={(e) => setText(e.target.value)} className="field w-56 pl-8" placeholder="Search saved jobs" /></label>
        {(Object.keys(FILTERS) as FilterId[]).map((id) => (
          <select key={id} aria-label={FILTERS[id][0]} className="field w-auto max-w-34" value={filters[id] ?? ""} onChange={(e) => setFilters({ ...filters, [id]: e.target.value })}>
            <option value="">{FILTERS[id][0]}</option>
            {FILTERS[id][1].map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        ))}
        {filtered && <Button tone="ghost" onClick={() => { setFilters({}); setText(""); }}>Clear</Button>}
      </div>
      {shown.length === 0 ? (
        jobs.length === 0 ? <Empty title="No jobs yet">Start a search from Today, or paste a job you found.</Empty> : <Empty title="Nothing matches">Try another view or clear the filters.</Empty>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
          {shown.map((j) => (
            <li key={j.id}>
              <button type="button" onClick={() => open(j.id)} className="grid w-full grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 text-left hover:bg-raised">
                <Score value={j.match?.score} />
                <span className="min-w-0">
                  <span className="block truncate"><span className="font-medium">{j.title}</span> <span className="text-muted">{j.company.name}</span></span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <Status value={j.vacancy} />
                    {j.location && <span className="max-w-60 truncate">{j.location}</span>}
                    {j.employment_type !== "unknown" && <span>{word(j.employment_type)}</span>}
                    {pay(j) && <span className="text-ink">{pay(j)}</span>}
                    {j.ppo === "yes" && <span>PPO</span>}
                    {(postingAge(j.posted_on, today()) ?? 0) > OLD_POSTING_DAYS && <span className="text-warn">Posted {postingAge(j.posted_on, today())} days ago</span>}
                    {j.role_family !== "other" && <span>{ROLE_FAMILIES[j.role_family as RoleFamily]}</span>}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1 text-xs text-muted"><Tag>{stageLabel(j.application.stage)}</Tag><span>Found {dayLabel(j.discovered_at)}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <JobSheet job={jobs.find((j) => j.id === selected) ?? null} profileVersion={profileVersion} onClose={() => open(null)} />
    </div>
  );
}
