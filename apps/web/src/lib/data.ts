import "server-only";
import type { Evidence, Stage } from "@fairlead/core";
import { requireOwner } from "./auth";

type Part = { score: number; max: number; why: string };
export type Match = {
  score: number;
  profile_version: number;
  created_at: string;
  breakdown: Record<"skills" | "role_fit" | "eligibility" | "evidence" | "preferences", Part>;
  detail: {
    eligible: "yes" | "likely" | "unclear" | "no";
    eligibility_note: string;
    matched_skills: string[];
    missing_skills: string[];
    strengths: string[];
    weaknesses: string[];
    outlook: "strong" | "reasonable" | "long_shot";
    outlook_reason: string;
    preparation: string[];
    best_first_move: string;
    cap: string | null;
  };
};
export type Job = {
  id: string;
  title: string;
  role_family: string;
  description: string | null;
  location: string | null;
  work_mode: string;
  employment_type: string;
  comp_min: number | null;
  comp_max: number | null;
  comp_currency: string | null;
  comp_period: "month" | "year" | null;
  posted_on: string | null;
  deadline_on: string | null;
  experience_min_years: number | null;
  experience_text: string | null;
  eligibility: string | null;
  skills: string[];
  ppo: "yes" | "no" | "unknown";
  apply_url: string;
  evidence: Evidence;
  vacancy: "open" | "closed" | "unverified";
  verified_at: string | null;
  verification_note: string | null;
  source_kind: string;
  discovered_at: string;
  company: { name: string; website: string | null; basics: { summary?: string; stage?: string } };
  sources: { url: string; kind: string; seen_at: string }[];
  match: Match | null;
  application: {
    id: string;
    stage: Stage;
    board_rank: number;
    notes: string;
    next_action: string | null;
    next_action_due: string | null;
    applied_at: string | null;
  };
};
export type AgentJob = { id: string; kind: string; status: string; requested_at: string; finished_at: string | null; error: string | null; summary: Record<string, unknown> };
export type AgentEvent = { id: number; job_id: string; kind: string; message: string; url: string | null; created_at: string };
export type Worker = { last_seen_at: string; claude_ready: boolean; detail: string | null; version: string; quota: Record<string, unknown> | null } | null;

export async function getJobs(): Promise<Job[]> {
  const db = await requireOwner();
  const { data, error } = await db
    .from("opportunities")
    .select(
      `id, title, role_family, description, location, work_mode, employment_type, comp_min, comp_max, comp_currency, comp_period,
       posted_on, deadline_on, experience_min_years, experience_text, eligibility, skills, ppo, apply_url, evidence, vacancy,
       verified_at, verification_note, source_kind, discovered_at,
       company:companies!inner(name, website, basics), sources:opportunity_sources(url, kind, seen_at),
       matches(score, profile_version, created_at, breakdown, detail),
       applications!inner(id, stage, board_rank, notes, next_action, next_action_due, applied_at)`,
    )
    .order("discovered_at", { ascending: false })
    .order("profile_version", { referencedTable: "matches", ascending: false })
    .limit(1, { referencedTable: "matches" })
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data as unknown as (Omit<Job, "match" | "application"> & { matches: Match[]; applications: Job["application"] | Job["application"][] })[]).map(
    ({ matches, applications, ...job }) => ({ ...job, match: matches[0] ?? null, application: Array.isArray(applications) ? applications[0]! : applications }),
  );
}

export async function getAgent() {
  const db = await requireOwner();
  const [{ data: runs }, { data: worker }, { data: profile }] = await Promise.all([
    db.from("agent_jobs").select("id, kind, status, requested_at, finished_at, error, summary").order("requested_at", { ascending: false }).limit(12),
    db.from("worker_status").select("last_seen_at, claude_ready, detail, version, quota").maybeSingle(),
    db.from("profile").select("version").maybeSingle(),
  ]);
  const latest = runs?.find((r) => ["queued", "running"].includes(r.status)) ?? runs?.[0] ?? null;
  const { data: events } = latest
    ? await db.from("agent_events").select("id, job_id, kind, message, url, created_at").eq("job_id", latest.id).order("id").limit(300)
    : { data: [] };
  return { runs: (runs ?? []) as AgentJob[], latest: latest as AgentJob | null, events: (events ?? []) as AgentEvent[], worker: worker as Worker, profileVersion: (profile?.version ?? null) as number | null };
}
export type Agent = Awaited<ReturnType<typeof getAgent>>;
