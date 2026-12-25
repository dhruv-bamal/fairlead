import type { Job } from "./data";

export const GOALS = { applications: 3, outreach: 2 };
export type StageEvent = { to_stage: string | null; created_at: string };
type Task = { job: Job; label: string; late?: boolean };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const CLOSED = ["rejected", "withdrawn", "offer_declined", "offer_accepted"];
const byScore = (a: Job, b: Job) => (b.match?.score ?? -1) - (a.match?.score ?? -1);

/** Today's work, taken only from saved jobs and deadlines. Nothing here is generated. */
export function dailyPlan(jobs: Job[], now: string): { title: string; tasks: Task[] }[] {
  const live = jobs.filter((j) => !CLOSED.includes(j.application.stage));
  const due = live
    .filter((j) => j.application.next_action && j.application.next_action_due && j.application.next_action_due <= now)
    .sort((a, b) => a.application.next_action_due!.localeCompare(b.application.next_action_due!))
    .map((job) => ({ job, label: job.application.next_action!, late: job.application.next_action_due! < now }));
  const soon = new Date(Date.parse(now) + 3 * 86_400_000).toISOString().slice(0, 10);
  const open = live.filter((j) => j.vacancy !== "closed" && (!j.deadline_on || j.deadline_on >= now));
  const early = ["discovered", "shortlisted", "preparing"];
  const deadlines = open.filter((j) => early.includes(j.application.stage) && j.deadline_on && j.deadline_on <= soon);
  const apply = open.filter((j) => ["shortlisted", "preparing"].includes(j.application.stage) && !deadlines.includes(j)).sort(byScore).slice(0, 5);
  const waiting = live.filter((j) => j.application.stage === "applied" && !j.application.next_action && j.application.applied_at && day(j.application.applied_at) <= day(new Date(Date.parse(now) - 7 * 86_400_000).toISOString()));
  const review = open.filter((j) => j.application.stage === "discovered" && !deadlines.includes(j)).sort(byScore).slice(0, 5);
  return [
    { title: "Due now", tasks: due },
    { title: "Closing within three days", tasks: deadlines.map((job) => ({ job, label: "Apply before the deadline" })) },
    { title: "Apply", tasks: apply.map((job) => ({ job, label: "Submit your application" })) },
    { title: "Follow up", tasks: waiting.slice(0, 5).map((job) => ({ job, label: "No reply for a week" })) },
    { title: "Review", tasks: review.map((job) => ({ job, label: "Shortlist or withdraw" })) },
  ].filter((g) => g.tasks.length);
}

const APPLIED = ["applied"];
const REACHED = ["outreach", "follow_up"];

export function progress(events: StageEvent[], now: string) {
  const count = (stages: string[]) => events.filter((e) => day(e.created_at) === now && stages.includes(e.to_stage ?? "")).length;
  const active = new Set(events.filter((e) => [...APPLIED, ...REACHED].includes(e.to_stage ?? "")).map((e) => day(e.created_at)));
  // Today not being done yet does not break a streak; a missed yesterday does.
  let streak = 0;
  let cursor = Date.parse(now) - (active.has(now) ? 0 : 86_400_000);
  while (active.has(new Date(cursor).toISOString().slice(0, 10))) {
    streak++;
    cursor -= 86_400_000;
  }
  return { applications: count(APPLIED), outreach: count(REACHED), streak };
}
