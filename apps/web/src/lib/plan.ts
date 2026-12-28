import { roundName } from "@fairlead/core";
import type { Job, Message, OutreachRow, RoundRow, Step } from "./data";
import { clockLabel, dayLabel } from "./format";

export const GOALS = { applications: 3, outreach: 2 };
export type StageEvent = { to_stage: string | null; created_at: string };
type Task = { job: Job; label: string; late?: boolean; key?: string; href?: string };
const near = (on: string, now: string) => (on <= now ? "" : on === new Date(Date.parse(now) + 86_400_000).toISOString().slice(0, 10) ? "Tomorrow: " : `${dayLabel(on)}: `);
type Extra = { steps?: Step[]; messages?: OutreachRow[]; rounds?: Pick<RoundRow, "id" | "application_id" | "kind" | "name" | "on_date" | "at_time" | "status" | "preparation">[] };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const CLOSED = ["rejected", "withdrawn", "offer_declined", "offer_accepted"];
const byScore = (a: Job, b: Job) => (b.match?.score ?? -1) - (a.match?.score ?? -1);

/** Today's work, taken only from saved jobs and deadlines. Nothing here is generated. */
export function dailyPlan(jobs: Job[], now: string, { steps = [], messages = [], rounds = [] }: Extra = {}): { title: string; tasks: Task[] }[] {
  const live = jobs.filter((j) => !CLOSED.includes(j.application.stage));
  const byId = new Map(live.map((j) => [j.id, j]));
  const byApplication = new Map(live.map((j) => [j.application.id, j]));
  const who = (m: OutreachRow) => m.contact?.name ?? `someone at ${m.job.company}`;
  const about = (m: OutreachRow, label: string, late = false): Task[] => { const job = byId.get(m.job.id); return job ? [{ job, label, late, key: m.id }] : []; };
  const step = (s: Step): Task[] => { const job = byApplication.get(s.application_id); return job ? [{ job, label: s.text, late: s.due_on! < now, key: s.id, href: s.interview_id ? `/interviews?round=${s.interview_id}` : undefined }] : []; };
  const round = (r: (typeof rounds)[number], label: string): Task[] => { const job = byApplication.get(r.application_id); return job ? [{ job, label, key: r.id, href: `/interviews?round=${r.id}` }] : []; };
  const planned = steps.filter((s) => s.due_on && s.due_on <= now).flatMap(step);
  const soon = new Date(Date.parse(now) + 3 * 86_400_000).toISOString().slice(0, 10);
  const ahead = rounds.filter((r) => r.status === "planned");
  const when = (r: (typeof rounds)[number]) => (r.on_date ? `${near(r.on_date, now)}${roundName(r)}${r.at_time ? (r.kind === "assessment" ? `, by ${clockLabel(r.at_time)}` : ` at ${clockLabel(r.at_time)}`) : ""}` : `${roundName(r)}, no date yet`);
  const events = ahead.filter((r) => !r.on_date || (r.on_date >= now && r.on_date <= soon)).sort((a, b) => (a.on_date ?? "9").localeCompare(b.on_date ?? "9")).flatMap((r) => round(r, `${when(r)}${r.preparation ? "" : ". Not prepared"}`));
  const unwritten = ahead.filter((r) => r.on_date && r.on_date < now).flatMap((r) => round(r, `Write down how it went: ${roundName(r)}`));
  // A follow-up counts only once its first message is out and its day has come.
  const chase = messages.filter((m) => m.parent_id && m.due_on && m.due_on <= now && ["draft", "approved"].includes(m.status)).flatMap((m) => about(m, `Follow up with ${who(m)}`, m.due_on! < now));
  const first = messages.filter((m) => !m.parent_id);
  const send = [...first.filter((m) => m.status === "approved").flatMap((m) => about(m, `Send to ${who(m)}`)), ...first.filter((m) => m.status === "draft").flatMap((m) => about(m, `Review the draft to ${who(m)}`))].slice(0, 6);
  const due = live
    .filter((j) => j.application.next_action && j.application.next_action_due && j.application.next_action_due <= now)
    .sort((a, b) => a.application.next_action_due!.localeCompare(b.application.next_action_due!))
    .map((job) => ({ job, label: job.application.next_action!, late: job.application.next_action_due! < now }));
  const open = live.filter((j) => j.vacancy !== "closed" && (!j.deadline_on || j.deadline_on >= now));
  const early = ["discovered", "shortlisted", "preparing"];
  const deadlines = open.filter((j) => early.includes(j.application.stage) && j.deadline_on && j.deadline_on <= soon);
  const apply = open.filter((j) => ["shortlisted", "preparing"].includes(j.application.stage) && !deadlines.includes(j)).sort(byScore).slice(0, 5);
  const waiting = live.filter((j) => j.application.stage === "applied" && !j.application.next_action && j.application.applied_at && day(j.application.applied_at) <= day(new Date(Date.parse(now) - 7 * 86_400_000).toISOString()));
  const review = open.filter((j) => j.application.stage === "discovered" && !deadlines.includes(j)).sort(byScore).slice(0, 5);
  return [
    { title: "Interviews and assessments", tasks: events },
    { title: "Due now", tasks: [...due, ...unwritten, ...planned] },
    { title: "Closing within three days", tasks: deadlines.map((job) => ({ job, label: "Apply before the deadline" })) },
    { title: "Apply", tasks: apply.map((job) => ({ job, label: "Submit your application" })) },
    { title: "Messages", tasks: send },
    { title: "Follow up", tasks: [...chase, ...waiting.slice(0, 5).map((job) => ({ job, label: "No reply for a week" }))] },
    { title: "Review", tasks: review.map((job) => ({ job, label: "Shortlist or withdraw" })) },
  ].filter((g) => g.tasks.length);
}

export type ThreadState = "follow_up" | "ready" | "review" | "waiting" | "done";
/** Where a first message and its follow-ups stand. */
export function threadState(messages: Message[], now: string): ThreadState {
  const first = messages.find((m) => !m.parent_id)!;
  // An answer to someone's email is finished once it is sent.
  if (messages.some((m) => m.status === "replied") || (first.purpose === "reply" && first.status === "sent")) return "done";
  if (first.status === "draft") return "review";
  if (first.status === "approved") return "ready";
  const next = messages.filter((m) => m.parent_id && ["draft", "approved"].includes(m.status));
  if (next.some((m) => m.due_on && m.due_on <= now)) return "follow_up";
  return next.length || messages.some((m) => m.status === "sent") ? "waiting" : "done";
}

/** Applications count on the day you applied, outreach on the day you marked it as sent. */
export function progress(appliedAt: string[], events: StageEvent[], sent: string[], now: string) {
  const applied = appliedAt.map(day);
  const reached = sent.map(day);
  const active = new Set([...applied, ...reached, ...events.filter((e) => ["outreach", "follow_up"].includes(e.to_stage ?? "")).map((e) => day(e.created_at))]);
  // Today not being done yet does not break a streak; a missed yesterday does.
  let streak = 0;
  let cursor = Date.parse(now) - (active.has(now) ? 0 : 86_400_000);
  while (active.has(new Date(cursor).toISOString().slice(0, 10))) {
    streak++;
    cursor -= 86_400_000;
  }
  return { applications: applied.filter((d) => d === now).length, outreach: reached.filter((d) => d === now).length, streak };
}
