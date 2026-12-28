import "server-only";
import { analyse, recommendResume, type ContactKind, type DocumentKind, type Dossier, type Evidence, type Flag, type MailKind, type HistoryJob, type Preparation, type Purpose, type ResumeContent, type ResumeDetail, type ResumeInfo, type RoleFamily, type RoundKind, type RoundResult, type Stage } from "@fairlead/core";
import { cache } from "react";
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
  /** Missing when the job was added from an email and its posting is not pasted yet. */
  apply_url: string | null;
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
    resume_id: string | null;
  };
  /** The best saved resume for this job, and how the latest request to tailor one went. */
  resume: { id: string; title: string; version: number; kind: string; reason: string; stale: boolean } | null;
  tailoring: { busy: boolean; error: string | null };
  /** The version you said you applied with, even if a newer one exists now. */
  used: { id: string; title: string; version: number } | null;
};
export type Resume = ResumeInfo & { series: string; author: "claude" | "owner" | "profile"; file_name: string | null; content: ResumeContent | null; detail: Partial<ResumeDetail>; parent_id: string | null };
export type AgentJob = { id: string; kind: string; status: string; requested_at: string; finished_at: string | null; error: string | null; summary: Record<string, unknown> };
export type AgentEvent = { id: number; job_id: string; kind: string; message: string; url: string | null; created_at: string };
export type Worker = { last_seen_at: string; claude_ready: boolean; detail: string | null; version: string; quota: Record<string, unknown> | null } | null;

/** Shared within one page load, because analytics counts from the same jobs. */
export const getJobs = cache(loadJobs);
async function loadJobs(): Promise<Job[]> {
  const db = await requireOwner();
  const [{ data, error }, { data: resumes }, { data: profile }, { data: runs }] = await Promise.all([db
    .from("opportunities")
    .select(
      `id, title, role_family, description, location, work_mode, employment_type, comp_min, comp_max, comp_currency, comp_period,
       posted_on, deadline_on, experience_min_years, experience_text, eligibility, skills, ppo, apply_url, evidence, vacancy,
       verified_at, verification_note, source_kind, discovered_at,
       company:companies!inner(name, website, basics), sources:opportunity_sources(url, kind, seen_at),
       matches(score, profile_version, created_at, breakdown, detail),
       applications!inner(id, stage, board_rank, notes, next_action, next_action_due, applied_at, resume_id)`,
    )
    .order("discovered_at", { ascending: false })
    .order("profile_version", { referencedTable: "matches", ascending: false })
    .limit(1, { referencedTable: "matches" })
    .limit(1000),
    db.from("resumes").select("id, kind, title, version, role_family, opportunity_id, profile_version, created_at, archived_at").order("created_at", { ascending: false }).limit(500),
    db.from("profile").select("version").maybeSingle(),
    db.from("agent_jobs").select("status, error, payload").eq("kind", "resume").order("requested_at", { ascending: false }).limit(40),
  ]);
  if (error) throw new Error(error.message);
  const tailoring = new Map<string, Job["tailoring"]>();
  for (const r of runs ?? []) {
    const id = target(r.payload);
    if (id && !tailoring.has(id)) tailoring.set(id, { busy: ["queued", "running"].includes(r.status), error: r.status === "failed" ? r.error : null });
  }
  const used = (a: Job["application"] | Job["application"][]): Job["used"] => {
    const id = (Array.isArray(a) ? a[0]! : a).resume_id;
    return ((resumes ?? []) as ResumeInfo[]).find((r) => r.id === id) ?? null;
  };
  const best = (job: { id: string; role_family: string }): Job["resume"] => {
    const found = recommendResume((resumes ?? []) as ResumeInfo[], job);
    if (!found) return null;
    const { id, title, version, kind, profile_version } = found.resume;
    return { id, title, version, kind, reason: found.reason, stale: profile_version != null && profile != null && profile_version < profile.version };
  };
  return (data as unknown as (Omit<Job, "match" | "application" | "resume" | "tailoring" | "used"> & { matches: Match[]; applications: Job["application"] | Job["application"][] })[]).map(
    ({ matches, applications, ...job }) => ({ ...job, match: matches[0] ?? null, application: Array.isArray(applications) ? applications[0]! : applications, used: used(applications), resume: best(job), tailoring: tailoring.get(job.id) ?? { busy: false, error: null } }),
  );
}

export type Contact = { id: string; name: string; title: string; kind: ContactKind; profile_url: string | null; email: string | null; source_url: string | null; status: "verified" | "estimated" | null };
export type Message = {
  id: string; application_id: string; parent_id: string | null; channel: "email" | "linkedin" | "other"; purpose: Purpose; subject: string; body: string; flags: Flag[];
  status: "draft" | "approved" | "sent" | "replied" | "no_reply" | "dismissed"; wait_days: number | null; due_on: string | null; sent_at: string | null; replied_at: string | null; edited: boolean;
  author: "claude" | "owner"; created_at: string; contact: Contact | null; email_id: string | null; gmail_draft_at: string | null;
  /** How the latest request to copy it into Gmail went. */
  copying: Run;
};
type Run = { busy: boolean; error: string | null };
export type Step = { id: string; application_id: string; text: string; kind: string; due_on: string | null; done_at: string | null; author: string; interview_id: string | null };
export type JobPlan = {
  strategy: { detail: { routes: { route: string; why: string }[]; summary: string; risks: string[]; researched: boolean }; profile_version: number; created_at: string } | null;
  steps: Step[]; messages: Message[]; contacts: Contact[]; company_id: string; dossier: Dossier | null; dossier_at: string | null;
  rounds: Round[]; documents: SavedDocument[];
  run: { busy: boolean; error: string | null };
};
/** One interview or test. Times are India time. */
export type Round = {
  id: string; application_id: string; kind: RoundKind; name: string; on_date: string | null; at_time: string | null; place: string; notes: string;
  status: "planned" | "done" | "cancelled"; result: RoundResult | null; rating: number | null; went_well: string; to_improve: string; asked: string; weak_topics: string[]; email_id: string | null;
};
export type SavedDocument = { id: string; kind: DocumentKind; title: string; file_name: string; bytes: number; created_at: string };
const ROUND = "id, application_id, kind, name, on_date, at_time, place, notes, status, result, rating, went_well, to_improve, asked, weak_topics, email_id";
const STEP = "id, application_id, text, kind, due_on, done_at, author, interview_id";
const CONTACT = "id, name, title, kind, profile_url, email, source_url, status";
const MESSAGE = `id, application_id, parent_id, channel, purpose, subject, body, flags, status, wait_days, due_on, sent_at, replied_at, edited, author, created_at, email_id, gmail_draft_at, contact:contacts(${CONTACT})`;
type Saved = Omit<Message, "copying">;
const IDLE: Run = { busy: false, error: null };

/** The latest run for each job, email or message. */
async function latestRuns(db: Awaited<ReturnType<typeof requireOwner>>, kind: string): Promise<Map<string, Run>> {
  const { data } = await db.from("agent_jobs").select("status, error, payload").eq("kind", kind).order("requested_at", { ascending: false }).limit(40);
  const runs = new Map<string, Run>();
  for (const r of data ?? []) {
    const id = target(r.payload);
    if (id && !runs.has(id)) runs.set(id, { busy: ["queued", "running"].includes(r.status), error: r.status === "failed" ? r.error : null });
  }
  return runs;
}

export async function loadPlan(opportunity: string, application: string): Promise<JobPlan> {
  const db = await requireOwner();
  const [{ data: strategy }, { data: steps }, { data: messages }, { data: job, error }, { data: runs }, copies, { data: rounds }, { data: documents }] = await Promise.all([
    db.from("strategies").select("detail, profile_version, created_at").eq("application_id", application).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("application_tasks").select(STEP).eq("application_id", application).is("interview_id", null).is("dismissed_at", null).order("due_on", { nullsFirst: false }).order("created_at").limit(60),
    db.from("outreach").select(MESSAGE).eq("application_id", application).neq("status", "dismissed").order("created_at").limit(100),
    db.from("opportunities").select(`company:companies!inner(id, dossier, dossier_at, contacts(${CONTACT}))`).eq("id", opportunity).is("companies.contacts.archived_at", null).single(),
    db.from("agent_jobs").select("status, error, payload").in("kind", ["dossier", "strategy"]).order("requested_at", { ascending: false }).limit(40),
    latestRuns(db, "gmail_draft"),
    db.from("interviews").select(ROUND).eq("application_id", application).neq("status", "cancelled").order("on_date").order("at_time").limit(50),
    db.from("documents").select("id, kind, title, file_name, bytes, created_at").eq("application_id", application).order("created_at", { ascending: false }).limit(100),
  ]);
  if (error) throw new Error(error.message);
  const company = job.company as unknown as { id: string; dossier: Dossier | null; dossier_at: string | null; contacts: Contact[] };
  const run = runs?.find((r) => target(r.payload) === opportunity);
  return {
    strategy: strategy as JobPlan["strategy"], steps: (steps ?? []) as Step[], messages: ((messages ?? []) as unknown as Saved[]).map((m) => ({ ...m, copying: copies.get(m.id) ?? IDLE })), contacts: company.contacts, company_id: company.id,
    dossier: company.dossier, dossier_at: company.dossier_at, rounds: (rounds ?? []) as Round[], documents: (documents ?? []) as SavedDocument[],
    run: { busy: !!run && ["queued", "running"].includes(run.status), error: run?.status === "failed" ? run.error : null },
  };
}

export type OutreachRow = Message & { job: { id: string; title: string; company: string } };
/** Messages across all jobs, for the Outreach page and the daily plan. */
export async function getOutreach(): Promise<OutreachRow[]> {
  const db = await requireOwner();
  const [{ data, error }, copies] = await Promise.all([db.from("outreach").select(`${MESSAGE}, application:applications!inner(opportunity:opportunities!inner(id, title, company:companies!inner(name)))`).neq("status", "dismissed").order("created_at", { ascending: false }).limit(1000), latestRuns(db, "gmail_draft")]);
  if (error) throw new Error(error.message);
  return (data as unknown as (Saved & { application: { opportunity: { id: string; title: string; company: { name: string } } } })[]).map(({ application, ...m }) => ({ ...m, copying: copies.get(m.id) ?? IDLE, job: { id: application.opportunity.id, title: application.opportunity.title, company: application.opportunity.company.name } }));
}
export async function getContacts(): Promise<(Contact & { company: string })[]> {
  const db = await requireOwner();
  const { data, error } = await db.from("contacts").select(`${CONTACT}, companies!inner(name)`).is("archived_at", null).order("created_at", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data as unknown as (Contact & { companies: { name: string } })[]).map(({ companies, ...c }) => ({ ...c, company: companies.name }));
}
/** Open steps that are due by a date. */
export async function getDueSteps(by: string): Promise<Step[]> {
  const db = await requireOwner();
  const { data } = await db.from("application_tasks").select(STEP).is("done_at", null).is("dismissed_at", null).lte("due_on", by).order("due_on").limit(100);
  return (data ?? []) as Step[];
}

export type RoundRow = Round & {
  job: { id: string; title: string; company: string }; steps: Step[]; run: Run;
  preparation: { detail: Preparation; profile_version: number; created_at: string } | null;
};
/** Every round with its latest preparation. */
export async function getRounds(): Promise<RoundRow[]> {
  const db = await requireOwner();
  const [{ data, error }, runs] = await Promise.all([
    db.from("interviews").select(`${ROUND}, preparations(detail, profile_version, created_at), application_tasks(${STEP}), application:applications!inner(opportunity:opportunities!inner(id, title, company:companies!inner(name)))`)
      .is("application_tasks.dismissed_at", null).order("due_on", { referencedTable: "application_tasks", nullsFirst: false }).order("created_at", { referencedTable: "application_tasks" })
      .order("created_at", { referencedTable: "preparations", ascending: false }).limit(1, { referencedTable: "preparations" })
      .order("on_date", { nullsFirst: false }).order("at_time", { nullsFirst: false }).limit(500),
    latestRuns(db, "prepare"),
  ]);
  if (error) throw new Error(error.message);
  type Saved = Round & { preparations: NonNullable<RoundRow["preparation"]>[]; application_tasks: Step[]; application: { opportunity: { id: string; title: string; company: { name: string } } } };
  return (data as unknown as Saved[]).map(({ preparations, application_tasks, application: { opportunity: o }, ...r }) =>
    ({ ...r, preparation: preparations[0] ?? null, steps: application_tasks, job: { id: o.id, title: o.title, company: o.company.name }, run: runs.get(r.id) ?? IDLE }));
}

/** The job, kind of role, round, email or message a request was for. Read from the signed text, which is only ever displayed here. */
function target(payload: string): string | null {
  try {
    const { params } = JSON.parse(payload) as { params: { opportunity_id?: string; role_family?: string; email_id?: string; message_id?: string; interview_id?: string } };
    return params.opportunity_id ?? params.role_family ?? params.email_id ?? params.message_id ?? params.interview_id ?? null;
  } catch {
    return null;
  }
}

export async function getResumes() {
  const db = await requireOwner();
  const [{ data, error }, { data: profile }, { data: runs }] = await Promise.all([
    db.from("resumes").select("id, kind, series, title, version, role_family, opportunity_id, profile_version, created_at, archived_at, author, file_name, content, detail, parent_id").order("created_at", { ascending: false }).limit(500),
    db.from("profile").select("version").maybeSingle(),
    db.from("agent_jobs").select("id").eq("kind", "resume").in("status", ["queued", "running"]),
  ]);
  if (error) throw new Error(error.message);
  return { resumes: data as unknown as Resume[], profileVersion: (profile?.version ?? null) as number | null, working: runs?.length ?? 0 };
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

export type MailState = { connected: boolean; address: string | null; can_draft: boolean; can_remind: boolean; last_sync_at: string | null; error: string | null; daily_check: boolean; reminders: boolean };
export async function getMailState(): Promise<{ state: MailState; review: number }> {
  const db = await requireOwner();
  const [{ data, error }, { count }] = await Promise.all([
    db.from("mail_state").select("connected, address, can_draft, can_remind, last_sync_at, error, daily_check, reminders").single(),
    db.from("emails").select("id", { count: "exact", head: true }).eq("status", "review"),
  ]);
  if (error) throw new Error(error.message);
  return { state: data as MailState, review: count ?? 0 };
}

/** Counted from the saved history each time, so nothing can drift from what really happened. */
export async function getAnalytics() {
  const db = await requireOwner();
  /** The API returns at most 1000 rows at a time. */
  const moves = async () => {
    const rows: { application_id: string; to_stage: Stage; created_at: string }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from("application_events").select("application_id, to_stage, created_at").eq("kind", "stage").order("id").range(from, from + 999);
      if (error) throw new Error(error.message);
      rows.push(...(data as typeof rows));
      if (data.length < 1000) return rows;
    }
  };
  const [jobs, events, { data: mails, error: e1 }, { count, error: e2 }, { data: sent, error: e3 }, { data: plans, error: e4 }, { data: resumes, error: e5 }] = await Promise.all([
    getJobs(), moves(),
    db.from("emails").select("application_id, to_stage, received_at").eq("status", "done").not("to_stage", "is", null).limit(1000),
    db.from("emails").select("id", { count: "exact", head: true }).eq("status", "review"),
    db.from("outreach").select("application_id").in("status", ["sent", "replied", "no_reply"]).neq("purpose", "reply").limit(1000),
    db.from("strategies").select("application_id").limit(1000),
    db.from("resumes").select("id, kind").limit(1000),
  ]);
  const failed = e1 ?? e2 ?? e3 ?? e4 ?? e5;
  if (failed) throw new Error(failed.message);
  // An answer counts from the day it arrived, not the day you confirmed it here.
  const arrived = new Map(mails!.map((m) => [`${m.application_id} ${m.to_stage}`, m.received_at as string]));
  const own = Map.groupBy(events, (e) => e.application_id);
  const messaged = new Set(sent!.map((m) => m.application_id)), planned = new Set(plans!.map((p) => p.application_id));
  const kinds = new Map(resumes!.map((r) => [r.id, r.kind as HistoryJob["resume"]]));
  const history = jobs.map(({ application: a, ...j }): HistoryJob => ({
    company: j.company.name, title: j.title, role: j.role_family as RoleFamily, stage: a.stage as Stage, found_at: j.discovered_at, applied_at: a.applied_at, score: j.match?.score ?? null, missing: j.match?.detail.missing_skills ?? null,
    moves: (own.get(a.id) ?? []).map((e) => ({ to: e.to_stage, at: arrived.get(`${a.id} ${e.to_stage}`) ?? e.created_at })),
    resume: a.resume_id ? kinds.get(a.resume_id) ?? null : null, messaged: messaged.has(a.id), planned: planned.has(a.id),
  }));
  const open = jobs.filter((j) => ["discovered", "shortlisted", "preparing"].includes(j.application.stage) && j.vacancy !== "closed");
  return analyse(history, Date.now(), { emails: count ?? 0, open: open.length, strong: open.filter((j) => (j.match?.score ?? 0) >= 75).length });
}

export type InboxEmail = {
  id: string; thread_id: string | null; received_at: string; kind: MailKind; from_name: string; from_email: string; subject: string; summary: string; quote: string | null; application_id: string | null;
  proposed_stage: Stage | null; event_on: string | null; event_time: string | null; event_words: string | null; reasons: string[]; status: "review" | "done" | "dismissed" | "spam"; spam_signs: string[] | null; added_job: boolean; decided_by: "worker" | "owner" | null; from_stage: Stage | null; to_stage: Stage | null;
  reply: Run & { drafted: boolean };
};
export async function getInbox() {
  const db = await requireOwner();
  const [{ data, error }, { data: applications }, { data: runs }, replies] = await Promise.all([
    db.from("emails").select("id, thread_id, received_at, kind, from_name, from_email, subject, summary, quote, application_id, proposed_stage, event_on, event_time, event_words, reasons, status, spam_signs, added_job, decided_by, from_stage, to_stage, outreach(status)")
      .neq("status", "ignored").order("received_at", { ascending: false }).limit(300),
    db.from("applications").select("id, opportunity:opportunities!inner(id, title, company:companies!inner(name))").limit(1000),
    db.from("agent_jobs").select("status, error").in("kind", ["mail", "daily"]).order("requested_at", { ascending: false }).limit(3),
    latestRuns(db, "reply"),
  ]);
  if (error) throw new Error(error.message);
  const jobs = (applications as unknown as { id: string; opportunity: { id: string; title: string; company: { name: string } } }[] | null ?? [])
    .map((a) => ({ id: a.id, opportunity_id: a.opportunity.id, title: a.opportunity.title, company: a.opportunity.company.name })).sort((a, b) => a.company.localeCompare(b.company) || a.title.localeCompare(b.title));
  return {
    emails: (data as unknown as (Omit<InboxEmail, "reply"> & { outreach: { status: string }[] })[]).map(({ outreach, ...e }): InboxEmail => ({ ...e, reply: { ...(replies.get(e.id) ?? IDLE), drafted: outreach.some((m) => m.status !== "dismissed") } })),
    jobs, syncing: !!runs?.some((r) => ["queued", "running"].includes(r.status)), error: runs?.[0]?.status === "failed" ? (runs[0].error as string | null) : null,
  };
}
export type Inbox = Awaited<ReturnType<typeof getInbox>>;
