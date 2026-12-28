import { z } from "zod";
import { companyKey } from "./dedupe.ts";
import type { Profile } from "./domain.ts";
import { normalText } from "./evidence.ts";
import { linkKey, type Seen } from "./outreach.ts";
import { numbersIn, resumeFromProfile, resumeText, unsupported } from "./resume.ts";

export const ROUND_KINDS = { assessment: "Assessment", technical: "Technical interview", behavioral: "Behavioral interview", hr: "HR interview", other: "Interview" } as const;
export type RoundKind = keyof typeof ROUND_KINDS;
export const ROUND_RESULTS = { waiting: "Waiting for the result", passed: "Passed", not_passed: "Not passed" } as const;
export type RoundResult = keyof typeof ROUND_RESULTS;
export const roundName = (r: { kind: string; name: string }) => r.name.trim() || ROUND_KINDS[r.kind as RoundKind] || "Interview";

export const DOCUMENT_KINDS = { offer: "Offer letter", assignment: "Assignment", posting: "Job description", certificate: "Certificate", other: "Other" } as const;
export type DocumentKind = keyof typeof DOCUMENT_KINDS;
export const DOCUMENT_TYPES = {
  pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", png: "image/png", jpg: "image/jpeg", txt: "text/plain",
} as const;
export type DocumentType = keyof typeof DOCUMENT_TYPES;
/** Whether a file's first bytes fit its name. */
export function looksLike(type: DocumentType, start: Uint8Array): boolean {
  const text = String.fromCharCode(...start.slice(0, 8));
  if (type === "pdf") return text.startsWith("%PDF-");
  if (type === "docx") return text.startsWith("PK\u0003\u0004");
  if (type === "png") return text.startsWith("\u0089PNG\r\n");
  if (type === "jpg") return text.startsWith("\u00ff\u00d8\u00ff");
  return !start.includes(0);
}

const minutes = (h: string, m: string | undefined, half: string) => (Number(h) % 12) * 60 + Number(m ?? 0) + (half.toLowerCase() === "p" ? 720 : 0);
const clock = (at: number) => `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
/** "at 3:30 pm" as 15:30, and the start of a range. Empty when no time is given, or when it may not be India time. */
export function timeIn(words: string): string | null {
  if (/\b(?:[pecm][sd]t|gmt|utc|bst|cet|sgt|[pecm]t)\b/i.test(words)) return null;
  const T = "(1[0-2]|0?[1-9])(?:[:.]([0-5]\\d))?";
  const range = words.match(new RegExp(`(?<![\\d:.])${T}\\s*(?:-|–|to)\\s*${T}\\s*([ap])\\.?m\\b`, "i"));
  if (range) {
    const [, h, m, h2, m2, half] = range as string[];
    const start = minutes(h!, m, half!);
    // "11 to 12:30 pm" starts in the morning.
    return clock(start > minutes(h2!, m2, half!) ? (start + 720) % 1440 : start);
  }
  const one = words.match(new RegExp(`(?<![\\d:.])${T}\\s*([ap])\\.?m\\b`, "i"));
  if (one) return clock(minutes(one[1]!, one[2], one[3]!));
  const day = words.match(/(?<![\d:.])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/);
  return day ? `${day[1]!.padStart(2, "0")}:${day[2]}` : null;
}

// ------------------------------------------------------- what others have reported
const text = (n: number) => z.string().trim().max(n);
export const REPORT_KINDS = { process: "How the rounds work", question: "Questions people were asked", advice: "Advice from people who interviewed" } as const;
export const reportsClaim = z.object({
  reports: z.array(z.object({
    about: z.enum(["process", "question", "advice"]),
    text: text(400).describe("One reported thing in your own words"),
    quote: text(240).describe("Exact words from the source that show it"),
    source_url: text(1000),
  })).max(16),
  not_found: z.array(text(160)).max(5).describe("What you looked for and could not find"),
});
export type Report = { about: keyof typeof REPORT_KINDS; text: string; quote: string | null; source_url: string; status: "verified" | "estimated" };

/**
 * Keeps a report only when its words were seen on a page or in a search that also names the company. The search tool
 * describes all its results together in its own words, so a report found only there loses its quote, is never verified,
 * and needs a link that names the company itself.
 */
export function gradeReports(claim: z.infer<typeof reportsClaim>, company: string, seen: Seen): { reports: Report[]; dropped: string[] } {
  const name = ` ${companyKey(company)} `;
  const names = (body: string) => ` ${normalText(body).replace(/[^a-z0-9]+/g, " ")} `.includes(name);
  const dropped: string[] = [];
  const reports = claim.reports.flatMap((r): Report[] => {
    const key = linkKey(r.source_url);
    const quote = normalText(r.quote);
    const page = key ? seen.pages.get(key)?.text : undefined;
    const enough = !!key && quote.split(" ").length >= 4;
    const onPage = enough && !!page && names(`${page} ${r.source_url}`) && normalText(page).includes(quote);
    const inResult = enough && seen.hits.some((h) => linkKey(h.url) === key && names(`${h.title} ${h.text} ${h.url}`) && normalText(`${h.title} ${h.text}`).includes(quote));
    const inSummary = enough && seen.hits.some((h) => linkKey(h.url) === key && names(`${h.title} ${h.url}`) && normalText(h.summary ?? "").includes(quote));
    if (!onPage && !inResult && !inSummary) {
      dropped.push(`${r.text.slice(0, 160)} (its source does not show this)`);
      return [];
    }
    // Its figures must be on the page as well, because the quote covers only part of it.
    const figures = new Set(onPage ? numbersIn(page!) : []);
    return [{ ...r, quote: onPage || inResult ? r.quote : null, status: onPage && numbersIn(r.text).every((n) => figures.has(n)) ? "verified" : "estimated" }];
  });
  return { reports, dropped };
}

// ---------------------------------------------------------------- practice, written by Claude
export const QUESTION_KINDS = { technical: "Technical", behavioral: "Behavioral", company: "About the company and role" } as const;
export const prepareClaim = z.object({
  focus: z.array(z.object({
    topic: text(80), why: text(240).describe("Why it is likely to matter in this round"),
    level: z.enum(["strong", "refresh", "learn"]).describe("strong: the profile shows it. refresh: known, needs practice. learn: missing from the profile"),
  })).min(2).max(8),
  questions: z.array(z.object({
    kind: z.enum(["technical", "behavioral", "company"]),
    question: text(320),
    checks: text(200).describe("What the interviewer wants to find out"),
    hints: z.array(text(220)).min(1).max(4).describe("Points to think about, not a finished answer"),
    uses: text(160).nullable().describe("The exact name of one project or job from the profile to answer with, or null"),
  })).min(4).max(14),
  ask_them: z.array(text(240)).min(2).max(5).describe("Questions the student can ask the interviewer"),
  steps: z.array(z.object({ text: text(220), days_before: z.number().int().min(0).max(14) })).min(2).max(8),
});
export type PrepareClaim = z.infer<typeof prepareClaim>;
export type Preparation = {
  reports: Report[]; not_found: string[]; researched: boolean;
  focus: PrepareClaim["focus"]; questions: PrepareClaim["questions"]; ask_them: string[]; posting: boolean;
};

/** Ordinary capitalised words that claim nothing. */
const WORDS = "I AI API STAR HR CV README GitHub India";
/** Says that the student already did or has something. */
/** Admitting a gap is honest, so it is not a claim. */
const GAP = /\bnew to you\b|\bneither\b|\bnot (?:yet )?(?:in|on|part of) your\b|\b(?:missing|absent) from your\b|\b(?:do|does|did) not (?:yet )?(?:show|mention|list|include|cover)\b|\byou (?:have not|haven't|have never|do not|don't|lack)\b/i;
const LENGTH = /\b(?:\d+|one|two|three|four|five|ten)(?:(?:\s*(?:-|to)\s*|\s+)(?:\d+|two|three|four|five))?[\s-]+(?:minute|second|sentence|line|word|hour|day|week|point|part|step|example|reason|thing)s?\b/gi;
const CLAIMS = /\b(?:you(?:'ve| have)? (?:built|made|created|developed|designed|implemented|wrote|shipped|deployed|led|won|ran|solved|trained|used|worked|handled|improved|reduced|automated|managed|achieved|scaled|published)|your (?:(?!and\b|or\b|the\b)[\w+#.-]+ ){0,2}(?:experience|work|project|internship|job|time|achievement|result)s?)\b/i;

/** Checks lines about the student against the profile, and dates each step. */
export function buildPreparation(claim: PrepareClaim, profile: Profile, opts: { company: string; title: string; skills: string[]; today: string; on: string | null }) {
  const names = [...profile.projects.map((p) => p.name), ...profile.experience.flatMap((e) => [e.org, `${e.role} at ${e.org}`])];
  const mine = [resumeText(resumeFromProfile(profile)), ...profile.education.flatMap((e) => [e.school, e.degree, e.period, e.result]), opts.company, opts.title, WORDS, String(profile.projects.length), opts.on ? String(Number(opts.on.slice(8))) : ""].join("\n");
  const dropped: string[] = [];
  const known = profile.skills.flatMap((s) => s.items);
  // A question may ask how a project would grow, so only names, tools and numbers are checked there.
  const honest = (line: string, inflated = true) => {
    const reason = CLAIMS.test(line) && !GAP.test(line) ? unsupported(line.replace(LENGTH, "a few").replace(/\byour own\b/gi, "your"), mine, opts.skills, known, { inflated }) : null;
    if (reason) dropped.push(`${line} (${reason})`);
    return !reason;
  };
  const questions = claim.questions.flatMap((q) => {
    if (!honest(q.question, false)) return [];
    const uses = names.find((n) => normalText(n) === normalText(q.uses ?? "")) ?? null;
    const hints = q.hints.filter((h) => honest(h));
    return hints.length ? [{ ...q, hints, uses }] : [];
  });
  const from = Date.parse(opts.today), end = opts.on && opts.on >= opts.today ? Date.parse(opts.on) : null;
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const tasks = claim.steps.filter((s) => honest(s.text))
    .map((s) => ({ text: s.text, due_on: end == null ? null : day(Math.max(from, end - s.days_before * 86_400_000)) }))
    .sort((a, b) => (a.due_on ?? "").localeCompare(b.due_on ?? ""));
  return { focus: claim.focus.filter((f) => honest(f.why)), questions, ask_them: claim.ask_them, tasks, dropped };
}

// ---------------------------------------------------------------- how it is going
export type FinishedRound = { kind: string; result: string | null; rating: number | null; weak_topics: string[] };
/** Counts only. Below three finished rounds a pattern would be a guess, so none is shown. */
export const ENOUGH_ROUNDS = 3;
export function performance(rounds: FinishedRound[]) {
  const mean = (list: number[]) => (list.length ? Math.round((list.reduce((a, b) => a + b, 0) / list.length) * 10) / 10 : null);
  const kinds = (Object.keys(ROUND_KINDS) as RoundKind[]).flatMap((kind) => {
    const own = rounds.filter((r) => r.kind === kind);
    const decided = own.filter((r) => r.result === "passed" || r.result === "not_passed");
    return own.length ? [{ kind, done: own.length, decided: decided.length, passed: decided.filter((r) => r.result === "passed").length, rating: mean(own.flatMap((r) => r.rating ?? [])) }] : [];
  });
  const topics = new Map<string, number>();
  for (const r of rounds) for (const t of new Set(r.weak_topics.map((w) => w.trim().toLowerCase()).filter(Boolean))) topics.set(t, (topics.get(t) ?? 0) + 1);
  return { done: rounds.length, enough: rounds.length >= ENOUGH_ROUNDS, kinds, topics: [...topics].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10) };
}
