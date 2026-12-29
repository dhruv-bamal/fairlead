import { normalText } from "./evidence.ts";
import { type RoleFamily, type Stage } from "./domain.ts";

/** Percentages and comparisons need this many finished cases. Below it, only counts are shown. */
export const ENOUGH = 10;
/** An application gets this long before silence counts against it. */
export const WAIT_DAYS = 14;
const SILENT_DAYS = 30;
const DAY = 86_400_000;

export const STEPS = { found: "Found", shortlisted: "Shortlisted", applied: "Applied", replied: "Reply or test", interview: "Interview", offer: "Offer" } as const;
export type StepName = keyof typeof STEPS;
const NAMES = Object.keys(STEPS) as StepName[];
const LEVEL: Record<Stage, number | null> = {
  discovered: 0, shortlisted: 1, preparing: 1, applied: 2, outreach: 2, follow_up: 2, response_received: 3, assessment: 3, technical_interview: 4, hr_interview: 4, additional_rounds: 4,
  negotiation: 5, offer_received: 5, offer_accepted: 5, offer_declined: 5, rejected: null, withdrawn: null,
};
const [APPLIED, REPLIED, INTERVIEW, OFFER] = [2, 3, 4, 5];

export type HistoryJob = {
  company: string; title: string; role: RoleFamily | "other"; stage: Stage; found_at: string; applied_at: string | null;
  /** Every stage it moved to, oldest first. */
  moves: { to: Stage; at: string }[];
  score: number | null;
  /** What the posting asks for and the profile lacks. Null when the job was never scored. */
  missing: string[] | null;
  resume: "job" | "role" | "profile" | "upload" | null;
  messaged: boolean; planned: boolean;
};

type Journey = { level: number; reached: (string | null)[]; ended: { how: "rejected" | "withdrawn"; at: string } | null };
/**
 * How far one job got. A job that was moved back counts as corrected, so a slip on the board is not counted as an interview.
 * A rejection keeps what was reached before it.
 */
export function journey(job: Pick<HistoryJob, "stage" | "found_at" | "applied_at" | "moves">): Journey {
  let path: { level: number; at: string }[] = [{ level: 0, at: job.found_at }];
  let ended: Journey["ended"] = null;
  const last = job.moves.at(-1)?.to === job.stage ? [] : [{ to: job.stage, at: job.moves.at(-1)?.at ?? job.applied_at ?? job.found_at }];
  for (const { to, at } of [...job.moves, ...last]) {
    const level = LEVEL[to];
    if (level == null) { ended = { how: to as "rejected" | "withdrawn", at }; continue; }
    ended = null;
    path = path.filter((p) => p.level <= level);
    if (!path.some((p) => p.level === level)) path.push({ level, at });
  }
  if (job.applied_at) path = [...path.filter((p) => p.level !== APPLIED), { level: APPLIED, at: job.applied_at }];
  const level = Math.max(...path.map((p) => p.level));
  // Skipped steps were passed on the way, at the time of the next one.
  const reached = NAMES.map((_, n) => path.filter((p) => p.level >= n).map((p) => p.at).sort()[0] ?? null);
  return { level, reached, ended };
}

/** A share with the range it could really be in (Wilson interval, 95%). */
export type Rate = { hits: number; of: number; enough: boolean; share: number; low: number; high: number };
export function rate(hits: number, of: number): Rate {
  if (!of) return { hits, of, enough: false, share: 0, low: 0, high: 1 };
  const z = 1.96, p = hits / of, n = of;
  const mid = p + (z * z) / (2 * n), spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n)), base = 1 + (z * z) / n;
  return { hits, of, enough: of >= ENOUGH, share: p, low: Math.max(0, (mid - spread) / base), high: Math.min(1, (mid + spread) / base) };
}

/** One is called better only when both have enough cases and their ranges do not touch. */
export type Group = { key: string; name: string; applied: number; replies: Rate; interviews: number; rejected: number };
export function compare(groups: Group[]): { state: "few" | "same" | "differs"; best?: Group; worst?: Group } {
  const ready = groups.filter((g) => g.replies.enough).sort((a, b) => b.replies.share - a.replies.share);
  if (ready.length < 2) return { state: "few" };
  const [best, worst] = [ready[0]!, ready.at(-1)!];
  return best.replies.low > worst.replies.high ? { state: "differs", best, worst } : { state: "same" };
}

/** Postings word the same gap in many ways, so close ones are counted together. The words themselves are kept. */
const TOPICS: [string, RegExp][] = [
  ["LLM apps and APIs", /\bllms?\b|\bgen(?:erative)?[- ]?ai\b|language model|prompt/i],
  ["RAG and search", /\brag\b|retriev|vector|embedding|semantic search|\bsearch system/i],
  ["AI agents", /\bagent(?:s|ic)?\b|\blang(?:chain|graph)\b|tool use|\bmcp\b/i],
  ["Evaluating AI", /\bevals?\b|evaluation|benchmark|as[- ]judge|drift detection/i],
  ["Machine learning", /machine learning|\bml\b|deep learning|statistic|probability|pytorch|tensorflow|recommend|ranking|model (?:training|inference)|fine[- ]?tun/i],
  ["Cloud and deployment", /\baws\b|\bgcp\b|\bazure\b|cloud|serverless|docker|kubernetes|\bk8s\b|terraform|ci ?\/ ?cd|devops/i],
  ["Distributed systems and queues", /distributed|microservice|message queue|kafka|rabbitmq|concurren/i],
  ["Data pipelines", /data pipeline|\betl\b|\bspark\b|airflow|data engineering/i],
  ["Testing and debugging", /\btest(?:s|ing)?\b|debugg|incident/i],
  ["Monitoring and reliability", /monitor|observab|reliab|alerting/i],
  ["Databases", /\b(?:no|my|postgre)?sql\b|mongo|elasticsearch|redis|database(?!s? ?\/? ?vector)/i],
  ["System design", /system design|design principle|architecture/i],
  ["Integrations", /integration|connector/i],
  ["Frontend", /front[- ]?end|\breact\b|next\.?js|\bcss\b/i],
  ["Voice and speech", /\bvoice\b|speech/i],
];
export type Gap = { topic: string; jobs: number; words: string[] };
export function skillGaps(jobs: Pick<HistoryJob, "missing">[]): { scored: number; gaps: Gap[] } {
  const scored = jobs.filter((j) => j.missing);
  const found = new Map<string, { jobs: Set<number>; words: Map<string, string> }>();
  for (const [n, j] of scored.entries()) for (const phrase of j.missing!) {
    const topics = TOPICS.filter(([, like]) => like.test(phrase)).map(([name]) => name);
    for (const topic of topics.length ? topics : [phrase.trim()]) {
      const key = normalText(topic);
      const entry = found.get(key) ?? { jobs: new Set(), words: new Map([["", topic]]) };
      entry.jobs.add(n);
      entry.words.set(normalText(phrase), phrase.trim());
      found.set(key, entry);
    }
  }
  const gaps = [...found.values()].map(({ jobs: own, words }) => ({ topic: words.get("")!, jobs: own.size, words: [...words].filter(([k]) => k).map(([, w]) => w) }));
  // Asked for once is one company's wish, not a pattern.
  return { scored: scored.length, gaps: gaps.filter((g) => g.jobs > 1).sort((a, b) => b.jobs - a.jobs || a.topic.localeCompare(b.topic)).slice(0, 10) };
}

const istDay = (at: string | number) => new Date(at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
/** The Monday of that week, in India time. */
export const weekOf = (at: string | number) => { const day = Date.parse(istDay(at)); return new Date(day - ((new Date(day).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10); };
export type Week = { week: string; found: number; applied: number; answers: number; interviews: number };

export type Insight = { text: string; href?: string };
export type Waiting = { emails: number; open: number; strong: number };

export function analyse(jobs: HistoryJob[], now: number, waiting: Waiting = { emails: 0, open: 0, strong: 0 }, weeks = 8) {
  const all = jobs.map((job) => {
    const j = journey(job);
    const appliedAt = j.reached[APPLIED] ?? null;
    const rejected = j.ended?.how === "rejected" && j.level >= APPLIED;
    return { job, ...j, applied: appliedAt != null, appliedAt, rejected, age: appliedAt ? (now - Date.parse(appliedAt)) / DAY : 0, answeredAt: [j.reached[REPLIED], rejected ? j.ended!.at : null].filter((x) => x != null).sort()[0] ?? null };
  });
  type Row = (typeof all)[number];
  const applied = all.filter((r) => r.applied);
  const old = (list: Row[]) => list.filter((r) => r.age >= WAIT_DAYS);
  const share = (list: Row[], hit: (r: Row) => boolean) => rate(list.filter(hit).length, list.length);
  const positive = (r: Row) => r.level >= REPLIED;

  const funnel = NAMES.map((step, n) => ({ step, count: all.filter((r) => r.level >= n).length }));
  const first = Date.parse(weekOf(now)) - (weeks - 1) * 7 * DAY;
  const trend: Week[] = Array.from({ length: weeks }, (_, n) => ({ week: new Date(first + n * 7 * DAY).toISOString().slice(0, 10), found: 0, applied: 0, answers: 0, interviews: 0 }));
  const add = (at: string | null, field: Exclude<keyof Week, "week">) => { const week = at && trend.find((w) => w.week === weekOf(at)); if (week) week[field]++; };
  for (const r of all) { add(r.job.found_at, "found"); add(r.appliedAt, "applied"); add(r.answeredAt, "answers"); add(r.reached[INTERVIEW] ?? null, "interviews"); }

  const group = (named: (r: Row) => [string, string]): Group[] => [...Map.groupBy(applied, (r) => named(r).join("\n"))].map(([key, list]) => {
    const [id, name] = key.split("\n") as [string, string];
    return { key: id, name, applied: list.length, replies: share(old(list), positive), interviews: list.filter((r) => r.level >= INTERVIEW).length, rejected: list.filter((r) => r.rejected).length };
  }).sort((a, b) => b.applied - a.applied || a.name.localeCompare(b.name));
  const BANDS = ["high", "mid", "low", "none"];
  const band = (s: number | null): [string, string] => (s == null ? ["none", "Not scored"] : s >= 75 ? ["high", "Match 75 or more"] : s >= 60 ? ["mid", "Match 60 to 74"] : ["low", "Match under 60"]);
  const RESUMES = { job: "Resume tailored to the job", role: "Resume for the kind of role", profile: "General resume", upload: "Uploaded resume" } as const;
  const roles = group((r) => [r.job.role, r.job.role]);
  const strategies = {
    contact: group((r) => (r.job.messaged ? ["messaged", "Applied and wrote to someone"] : ["only", "Applied only"])),
    resume: group((r) => (r.job.resume ? [r.job.resume, RESUMES[r.job.resume]] : ["none", "Resume not recorded"])),
    score: group((r) => band(r.job.score)).sort((a, b) => BANDS.indexOf(a.key) - BANDS.indexOf(b.key)),
    plan: group((r) => (r.job.planned ? ["planned", "With an application plan"] : ["unplanned", "Without a plan"])),
  };

  const rejected = applied.filter((r) => r.rejected);
  const days = rejected.map((r) => (Date.parse(r.ended!.at) - Date.parse(r.appliedAt!)) / DAY).filter((d) => d >= 0).sort((a, b) => a - b);
  const rejections = {
    total: rejected.length, enough: rejected.length >= ENOUGH / 2,
    before: rejected.filter((r) => r.level === APPLIED).length, reply: rejected.filter((r) => r.level === REPLIED).length, interview: rejected.filter((r) => r.level >= INTERVIEW).length,
    days: days.length ? Math.round(days[Math.floor((days.length - 1) / 2)]!) : null,
    silent: applied.filter((r) => r.level === APPLIED && !r.ended && r.age >= SILENT_DAYS).length,
  };
  const interviewed = all.filter((r) => r.level >= INTERVIEW);
  const mature = old(applied);
  const rates = { answered: share(mature, (r) => r.answeredAt != null), positive: share(mature, positive), interview: share(mature, (r) => r.level >= INTERVIEW), offer: share(interviewed, (r) => r.level >= OFFER) };
  const skills = skillGaps(jobs);
  const week = { applied: applied.filter((r) => r.age < 7).length, answers: all.filter((r) => r.answeredAt && now - Date.parse(r.answeredAt) < 7 * DAY).length };

  // Plain rules with their numbers. Each one appears only when its numbers are there.
  const quiet = applied.filter((r) => r.level === APPLIED && !r.ended && r.age >= WAIT_DAYS && !r.job.messaged).length;
  const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const top = skills.gaps[0];
  const lead = Object.values(strategies).map(compare).find((c) => c.state === "differs");
  const insights: Insight[] = [
    ...(waiting.emails ? [{ text: `${n(waiting.emails, "email")} about applications ${waiting.emails === 1 ? "is" : "are"} waiting in your inbox. Until you answer ${waiting.emails === 1 ? "it" : "them"}, the numbers here are too low.`, href: "/inbox" }] : []),
    ...(week.applied < 5 && waiting.open ? [{ text: `You applied to ${n(week.applied, "job")} in the last 7 days. ${n(waiting.open, "saved job")} ${waiting.open === 1 ? "is" : "are"} still open${waiting.strong ? `, ${waiting.strong} with a match of 75 or more` : ""}.`, href: "/jobs" }] : []),
    ...(quiet ? [{ text: `${n(quiet, "application")} got no answer in ${WAIT_DAYS} days, and you have not written to anyone there.`, href: "/outreach" }] : []),
    ...(rates.positive.enough && rates.positive.high < 0.2 ? [{ text: `Only ${rates.positive.hits} of ${rates.positive.of} applications older than ${WAIT_DAYS} days got a positive reply. Sending more of the same is unlikely to help. Try a tailored resume or a message to the team.` }] : []),
    ...(lead ? [{ text: `“${lead.best!.name}” got more positive replies (${lead.best!.replies.hits} of ${lead.best!.replies.of}) than “${lead.worst!.name}” (${lead.worst!.replies.hits} of ${lead.worst!.replies.of}).` }] : []),
    ...(rejections.enough && rejections.interview > rejections.total / 2 ? [{ text: `${rejections.interview} of ${rejections.total} rejections came after an interview, so practice will help more than new applications.`, href: "/interviews" }] : []),
    ...(rejections.enough && rejections.before > rejections.total / 2 ? [{ text: `${rejections.before} of ${rejections.total} rejections came before any conversation, so look at the resume and at which jobs you choose.`, href: "/resumes" }] : []),
    ...(top && top.jobs >= 3 && top.jobs / skills.scored >= 0.3 ? [{ text: `${top.topic} is missing from your profile for ${top.jobs} of ${skills.scored} scored jobs. Learn it, or add it to your profile if you already know it.`, href: "/profile" }] : []),
  ];
  return {
    totals: { found: all.length, applied: applied.length, answers: applied.filter((r) => r.answeredAt).length, rejections: rejected.length, interviews: interviewed.length, offers: all.filter((r) => r.level >= OFFER).length, withdrawn: all.filter((r) => r.ended?.how === "withdrawn").length },
    mature: mature.length, funnel, trend, rates, roles, strategies, rejections, skills, week, insights,
  };
}
export type Analytics = ReturnType<typeof analyse>;
