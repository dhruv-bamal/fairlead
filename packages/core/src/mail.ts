import { z } from "zod";
import { companyKey } from "./dedupe.ts";
import type { Stage } from "./domain.ts";
import { normalText } from "./evidence.ts";
import { timeIn } from "./interview.ts";
import { domainOf, HIRING_SENDERS, linkTo, under } from "./senders.ts";
import { NO_HISTORY, spamCheck, type SenderHistory } from "./spam.ts";

export const MAIL_KINDS = {
  confirmation: "Application received", reply: "Reply", rejection: "Rejection",
  interview: "Interview invitation", assessment: "Assessment", offer: "Offer",
} as const;
export type MailKind = keyof typeof MAIL_KINDS;

export type MailHeader = { id: string; thread: string; from_name: string; from_email: string; subject: string; snippet: string; received_at: string; sender_ok: boolean; bulk: boolean };
export type Mail = MailHeader & { text: string };
export type MailJob = { id: string; title: string; company: string; website: string | null; stage: Stage; people: string[]; wrote_to: string[] };

/** Addresses that do not take an answer. */
export const noReply = (email: string) => /(?:^|[._+-])(?:no|do-?not|donot)[._-]?reply/i.test(email);

/** "Asha Rao <asha@x.example>" and its variations. */
export function parseSender(raw: string): { from_name: string; from_email: string } {
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^<>\s]+@[^<>\s]+)>\s*$/);
  const email = (m?.[2] ?? raw).trim().toLowerCase();
  return { from_name: (m?.[1] ?? "").trim().slice(0, 200), from_email: z.email().safeParse(email).success ? email : "" };
}

/** The results themselves, without notes and quoted text, where the sender's own words can appear. Null when it cannot be read safely. */
function checks(line: string): string[] | null {
  // An address in quotes can hold anything, even the end of a note. Real hiring mail does not use one.
  if (/"\s*@/.test(line)) return null;
  let out = "", depth = 0, quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "\\" && (quoted || depth)) i++;
    else if (quoted) quoted = c !== '"';
    else if (c === "(") depth++;
    else if (depth) depth -= c === ")" ? 1 : 0;
    else if (c === '"') quoted = true;
    else out += c;
  }
  return quoted || depth ? null : out.split(";").map((s) => s.trim());
}

/** Gmail records whether the sender is really who the address says. It writes its own line first, so later copies are ignored. */
export function senderOk(results: string | undefined, from: string): boolean {
  const [server, ...found] = (results && checks(results)) || [];
  if (!server || !/^mx\.google\.com\b/i.test(server)) return false;
  // Only a result that starts its own part counts, never one named inside an address.
  const dmarc = found.flatMap((s) => s.match(/^dmarc=(\w+)(?=\s|$)/i)?.[1]?.toLowerCase() ?? []);
  if (dmarc.includes("fail")) return false;
  if (dmarc.includes("pass")) return true;
  // The part before the @ is the signer's own choice, so only the domain after it counts.
  const signer = found.find((s) => /^dkim=pass(?=\s|$)/i.test(s))?.match(/\sheader\.[id]=(?:[^\s@]*@)?([a-z0-9.-]+)(?=\s|$)/i)?.[1]?.toLowerCase() ?? "";
  return signer.includes(".") && (under(domainOf(from), signer) || under(signer, domainOf(from)));
}

/** Codes, passwords and money never go to Claude, whoever sent them. */
const PRIVATE = /\b(otp|one[- ]time (?:password|code|pin)|verification code|security code|login code|passcode|password|sign[- ]?in attempt|new (?:login|sign[- ]?in)|debited|credited|upi|(?:account|card|bank) statement|invoice|payment (?:received|due|of)|order (?:placed|shipped|delivered))\b/i;
const SECRET = "(?:password|passcode|pin|otp|(?:access|login|security|verification|invite|one[- ]time) code)";
/** 482 913, 48-29-13 or 4 8 2 9: groups of one size, so a date after a code is not taken with it. Every repeat has a limit, because strangers write this text. */
const GROUPS = "(?:\\d{4}(?:[ -]\\d{4}){1,3}|\\d{3}(?:[ -]\\d{3}){1,3}|\\d{2}(?:[ -]\\d{2}){1,5}|\\d(?:[ -]\\d){3,11})(?!\\d)";
const CODE = `(?:${GROUPS}|(?=[a-z-]{0,11}\\d)[a-z\\d-]{4,12}\\b)`;
const BEFORE = new RegExp(`\\b${CODE}(?=\\s+(?:is|as)\\s+(?:(?:your|the|an?)\\s+(?:[\\w-]+\\s+){0,3})?${SECRET}\\b)`, "gi");
const FURTHER = new RegExp(`\\b(${SECRET}(?:\\s+[\\w-]+){1,6}?\\s*(?:\\bis\\b|[:=])\\s*)${CODE}`, "gi");
// After a colon or equals sign any word is taken. Otherwise it must look like a code, so "password policy" stays.
const AFTER = new RegExp(`\\b(${SECRET})(?:(?:\\s+is)?\\s*[:=]\\s*(?:${GROUPS}|\\S)|(?:\\s*(?:is|-)\\s*|\\s+)(?:${GROUPS}|(?=\\S{0,80}[\\d@#$%!])\\S))\\S*`, "gi");
/** Test emails often carry a login. Claude does not need it. docs/security.md lists what this cannot catch. */
export const hideCodes = (text: string) => text.replace(BEFORE, "[removed]").replace(FURTHER, "$1[removed]").replace(AFTER, "$1 [removed]");
const ALERTS = /\b(job alerts?|jobs? (?:for you|matching|near you|you may|you might|in your)|new jobs|(?:new|more|similar|recommended|latest|top) (?:jobs|internships|openings|roles)|\d+\+? (?:new )?(?:jobs|internships|openings)|recommended for you|newsletter|webinar|weekly digest|is hiring|are hiring|apply now|last (?:day|chance) to apply)\b/i;
const HIRING = /\b(your application|your candidature|your profile|application (?:was |has been |is )?(?:received|submitted|sent|update|status)|thank(?:s| you) for (?:applying|your (?:application|interest))|applied (?:for|to)|interview|assessment|coding (?:test|challenge|round)|online test|take[- ]home|assignment|shortlisted|next (?:step|round)s?|hiring (?:team|manager|process)|recruit(?:er|ment|ing)|talent (?:team|acquisition)|offer letter|not (?:be )?moving forward|other candidates)\b/i;

/** Decides from the sender, subject and preview alone. Everything else in the mailbox is left unread. */
export function worthReading(m: MailHeader, jobs: MailJob[]): boolean {
  const seen = `${m.subject}\n${m.snippet}`;
  if (!m.from_email || PRIVATE.test(seen)) return false;
  const domain = domainOf(m.from_email);
  if (jobs.some((j) => ["person", "domain"].includes(linkTo({ ...m, text: "" }, j) ?? ""))) return true;
  if (ALERTS.test(m.subject)) return false;
  // A saved company named by the sender or in the subject, for example "Rohit from Kiran Systems".
  if (!m.bulk && jobs.some((j) => linkTo({ ...m, text: "" }, j))) return true;
  // Gmail sorts most advertising into Promotions and Social. From there, only hiring services count.
  return HIRING_SENDERS.some((s) => under(domain, s)) || (!m.bulk && HIRING.test(seen));
}

/** The saved jobs an email could be about, so Claude is not shown the others. */
export const jobsFor = (m: Mail, jobs: MailJob[]) => jobs.filter((j) => linkTo(m, j));

export const mailClaim = z.object({
  emails: z.array(z.object({
    n: z.number().int().min(1).max(20).describe("The number of the email"),
    kind: z.enum(["confirmation", "reply", "rejection", "interview", "assessment", "offer", "other"]),
    application_id: z.string().max(60).nullable().describe("The id of the saved job this email is about, or null"),
    summary: z.string().trim().max(300).describe("One plain sentence. Empty for other"),
    quote: z.string().trim().max(240).describe("The exact sentence that decides the kind, copied from the email. Empty for other"),
    clear: z.boolean().describe("False when a careful person could read it another way"),
    round: z.enum(["technical", "hr", "unknown"]).nullish().describe("Only for an interview"),
    event: z.object({ date: z.string().max(20).describe("YYYY-MM-DD"), words: z.string().trim().max(160).describe("The exact words that give the date and time") }).nullish().describe("The date of the interview, or the last date for the assessment"),
    company: z.string().trim().max(120).nullish().describe("The company that would hire, as the email names it"),
    doubt: z.object({ why: z.enum(["money", "posing", "mass", "course"]), words: z.string().trim().max(200).describe("The exact words that show it") }).nullish().describe("Only when the email shows a sign of spam"),
  })).max(20),
});
export type MailClaim = z.infer<typeof mailClaim>["emails"][number];

/** The deciding sentence must also look like what Claude says it is. Code can check this; it cannot check meaning. */
const WORDING: Partial<Record<MailKind, RegExp>> = {
  confirmation: /thank(?:s| you) (?:so much )?for (?:applying|your (?:application|interest)|submitting)|application\b.{0,60}\b(?:received|submitted|sent|registered)|(?:received|got) your (?:\w+ ){0,3}application|successfully applied|have applied/i,
  rejection: /not (?:be )?(?:mov|proceed|progress|select|shortlist|able to (?:offer|move|proceed)|going to (?:move|proceed)|a (?:fit|match))|unfortunately|regret|other candidates|another candidate|(?:position|role) (?:has been|is) (?:filled|closed)|decided (?:not )?to (?:move|proceed|go|pursue)|unsuccessful/i,
  assessment: /assessment|(?:coding|hiring|programming|technical) (?:test|challenge|round|exercise)|online test|take[- ]home|assignment|hackerrank|hackerearth|codesignal|test link|(?:take|complete|finish|start|attempt|submit) (?:the|this|your|our|a|an) (?:\w+ ){0,4}(?:test|challenge)\b/i,
};
const STAGE: Record<MailKind, Stage> = { confirmation: "applied", reply: "response_received", rejection: "rejected", interview: "technical_interview", assessment: "assessment", offer: "offer_received" };
const ORDER: Stage[] = ["discovered", "shortlisted", "preparing", "applied", "outreach", "follow_up", "response_received", "assessment", "technical_interview", "hr_interview", "additional_rounds", "negotiation", "offer_received"];

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const shift = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);
/** The date must follow from the words, counted from the day the email arrived. */
function datedBy(date: string, said: string, received: string): boolean {
  if (!z.iso.date().safeParse(date).success || date < received || date > shift(received, 180)) return false;
  const w = said.toLowerCase();
  if (/\btoday\b/.test(w)) return date === received;
  if (/\btomorrow\b/.test(w)) return date === shift(received, 1);
  const within = w.match(/\b(?:within|in|next) (\d{1,2}|two|three|five|seven) days?\b/)?.[1];
  if (within) return date === shift(received, { two: 2, three: 3, five: 5, seven: 7 }[within] ?? Number(within));
  const weekday = DAYS.find((d) => new RegExp(`\\b${d.slice(0, 3)}(?:${d.slice(3)})?\\b`).test(w));
  if (weekday && DAYS[new Date(date).getUTCDay()] !== weekday) return false;
  const day = Number(date.slice(8));
  const numbered = new RegExp(`(?<![\\d:.])0?${day}(?:st|nd|rd|th)?(?![\\d:]|\\s*(?:am|pm)\\b)`).test(w);
  return numbered || (!!weekday && !/\d{1,2}(?:st|nd|rd|th)|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.test(w) && date <= shift(received, 7));
}

/** Sites that send confirmations and tests for a company, so their own name is not the company. */
const RELAYS = /^(?:hackerrank|hackerearth|codesignal|codility|mettl|mercer|hirevue|testgorilla|wellfound|linkedin|indeed|naukri|internshala|instahyre|cutshort|glassdoor|unstop|hirist|foundit|keka|greenhouse|lever|ashby|workday)\b/i;
const ROLE = "(?:role|position|opening|vacancy|job)";
const NAME = "([A-Z0-9][\\w&.'’-]*(?: (?:(?:of|and|the) )?[A-Z0-9&][\\w&.'’-]*){0,5})";
const COMPANY = [
  /\bapplication (?:to|with) (.{2,80}?)(?= (?:was|has|is|successfully|submitted|received|for)\b|[,;:!?|]| [-–] |$)/i,
  new RegExp(`\\b${ROLE} (?:at|with) ${NAME}`),
  new RegExp(`^${NAME} (?:has )?(?:invited|asked|asks|invites) you\\b`),
  new RegExp(`\\b(?:at|applying to|with) ${NAME}(?=\\.(?:\\s|$)|[,;:!?)]| [-–] |$)`),
];
const TITLE = [
  /\b(?:role|position|post) of (?:an? )?([^,;.!?\n]{2,90}?)(?= (?:at|with)\b|[,;.!?]|$)/i,
  new RegExp(`\\b(?:for|in|to|as) (?:the |an? |our )?((?:(?!\\b(?:for|in|to|as) (?:the|an?|our)\\b)[^;!?\\n]){2,90}?) ${ROLE}\\b`, "i"),
  /\bapplication for (?:the )?(.{2,90}?)(?= (?:at|with|has|was|is|received|submitted)\b|[,;!?]|$)/i,
  /\byour (.{2,60}?) application\b/i,
];
/** Words that show a match ran into the rest of the sentence. */
const NOT_TITLE = /^(?:the|an?|this|that|our|your|next|open|current|new|other|suitable|interview)$|\b(?:your|you|we|applying|applied|application|stage)\b/i;
const tidy = (s = "") => s.replace(/^[\s"“'‘:–-]+|[\s"”'’:,.!–-]+$/g, "").replace(/\s+/g, " ");

/** Reads the company and role out of an email, as a starting point for you to check. Empty when they are not plainly there. */
export function jobInEmail(e: { subject: string; from_name: string; quote: string | null; summary: string }): { company: string; title: string } {
  // "Nikhil Rao of Kiran Systems invited you" names the person first, and only the company is wanted.
  const summary = e.from_name && e.summary.startsWith(e.from_name) ? e.summary.slice(e.from_name.length).replace(/^ (?:of|from|at) /, "") : e.summary;
  const first = (patterns: RegExp[], ok: (s: string) => boolean) => patterns.flatMap((p) => [e.quote ?? "", e.subject, summary].map((t) => tidy(t.match(p)?.[1]))).find((s) => s.length > 1 && ok(s)) ?? "";
  const sender = tidy(e.from_name.replace(/\b(?:pvt|private|ltd|limited|inc|llp)\b\.?/gi, "").replace(/\b(?:hiring|recruit(?:ing|ment)|talent|acquisition|careers?|hr|people|jobs?|team|no-?reply)\b/gi, ""));
  const company = first(COMPANY, (s) => !RELAYS.test(s)) || (RELAYS.test(sender) ? "" : sender);
  const title = first(TITLE, (s) => !NOT_TITLE.test(s) && normalText(s) !== normalText(company));
  return { company, title: title.replace(/^interview\s*[-–:]\s*/i, "") };
}

export type MailRow = {
  gmail_id: string; thread_id: string; received_at: string; kind: MailKind | "other"; clear: boolean;
  from_name?: string; from_email?: string; subject?: string; summary?: string; quote?: string | null;
  application_id?: string | null; proposed_stage?: Stage | null; event_on?: string | null; event_words?: string | null; event_time?: string | null; reasons?: string[];
  spam?: boolean; spam_signs?: string[];
};

/** Turns Claude's reading into a row. Anything code cannot confirm becomes a reason for you to look. */
export function gradeMail(claim: MailClaim | undefined, m: Mail, jobs: MailJob[], history: SenderHistory = NO_HISTORY): MailRow {
  const base = { gmail_id: m.id, thread_id: m.thread, received_at: m.received_at };
  if (claim?.kind === "other") return { ...base, kind: "other", clear: false };
  const kind: MailKind = claim?.kind ?? "reply";
  const reasons: string[] = [];
  const body = normalText(`${m.subject}\n${m.text}`);
  const quote = claim?.quote ?? "";
  const quoted = quote.length > 7 && body.includes(normalText(quote));

  const linked = jobs.flatMap((job) => { const how = linkTo(m, job); return how ? [{ job, how }] : []; });
  const pick = linked.find((l) => l.job.id === claim?.application_id) ?? (linked.length === 1 ? linked[0] : undefined);
  const { spam, signs } = spamCheck(claim, m, jobs, history);
  reasons.push(...signs);
  if (!claim) reasons.push("Claude gave no answer for this email");
  if (!pick) reasons.push(linked.length ? "It could be about more than one saved job" : "No saved job matches this email");
  else {
    const same = linked.filter((l) => companyKey(l.job.company) === companyKey(pick.job.company));
    const titled = same.filter((l) => body.includes(normalText(l.job.title)));
    if (pick.job.id !== claim?.application_id) reasons.push("Check that this is the right job");
    else if (same.length > 1 && !(titled.length === 1 && titled[0] === pick)) reasons.push(`You saved ${same.length} jobs at ${pick.job.company}`);
    if (!m.sender_ok) reasons.push("Gmail could not confirm the sender");
    else if (pick.how === "name") reasons.push(`The address is not one known for ${pick.job.company}`);
  }
  if (claim && !quoted) reasons.push("The deciding sentence was not found in the email");
  else if (claim && (!claim.clear || !(WORDING[kind]?.test(quote) ?? true))) reasons.push("The wording can be read in more than one way");
  if (kind === "interview") reasons.push("Confirm the round and the date");
  if (kind === "offer") reasons.push("Offers are never recorded without you");
  if (kind === "reply" && !(pick && pick.job.wrote_to.includes(m.from_email))) reasons.push("Decide what this reply means for the job");

  const said = claim?.event?.words ?? "";
  const heard = said.length > 3 && body.includes(normalText(said));
  const received = new Date(m.received_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const dated = heard && datedBy(claim!.event!.date, said, received);
  if (heard && !dated) reasons.push("Check the date");

  const target = kind === "interview" && claim?.round === "hr" ? "hr_interview" : STAGE[kind];
  const now = pick?.job.stage;
  // Only forwards. A rejection can arrive at any time.
  const forward = !now || kind === "rejection" || (ORDER.includes(now) && ORDER.indexOf(target) > ORDER.indexOf(now));
  return {
    ...base, kind, clear: reasons.length === 0, from_name: m.from_name, from_email: m.from_email, subject: m.subject.slice(0, 300),
    summary: claim?.summary.slice(0, 400) || MAIL_KINDS[kind], quote: quoted ? quote : null, application_id: pick?.job.id ?? null,
    proposed_stage: forward ? target : null, event_on: dated ? claim!.event!.date : null, event_words: heard ? said : null, event_time: dated ? timeIn(said) : null, reasons: [...new Set(reasons)], spam, spam_signs: signs,
  };
}

// --------------------------------------------------------------- daily reminder
type About = { title: string; company: string };
export type DailyItems = {
  reminders: boolean; recheck: string[]; ready: number;
  closed: About[]; deadlines: (About & { on: string })[]; steps: (About & { text: string; kind: string; on: string })[];
  follow_ups: (About & { to: string | null; on: string })[]; review: { kind: string; from: string; subject: string }[];
};
const label = (on: string) => new Date(`${on}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

/** One plain email a day, and none when nothing is due. */
export function dailyDigest(d: DailyItems, today: string, site?: string): { subject: string; body: string; count: number } | null {
  const when = (on: string) => (on < today ? `overdue since ${label(on)}` : on === today ? "today" : label(on));
  const at = (x: About) => `${x.title}, ${x.company}`;
  const events = d.steps.filter((s) => ["interview", "assessment"].includes(s.kind));
  const groups: [string, string[]][] = [
    ["Interviews and assessments", events.map((s) => `${s.text} (${at(s)}), ${when(s.on)}`)],
    ["Emails that need your answer", d.review.map((r) => `${MAIL_KINDS[r.kind as MailKind] ?? "Email"} from ${r.from}: ${r.subject}`)],
    ["Closing soon", d.deadlines.map((x) => `${at(x)}, ${when(x.on)}`)],
    ["Steps due", d.steps.filter((s) => !events.includes(s)).map((s) => `${s.text} (${at(s)}), ${when(s.on)}`)],
    ["Follow-ups due", d.follow_ups.map((f) => `${f.to ?? "Someone"} about ${at(f)}, ${when(f.on)}`)],
    ["Approved and not sent yet", d.ready ? [`${d.ready} ${d.ready === 1 ? "message" : "messages"}`] : []],
    ["Closed since your last check", d.closed.map(at)],
  ];
  const shown = groups.filter(([, lines]) => lines.length);
  const count = shown.reduce((n, [, lines]) => n + lines.length, 0);
  if (!count) return null;
  const body = shown.map(([title, lines]) => [title, ...lines.slice(0, 10).map((l) => `- ${l}`), ...(lines.length > 10 ? [`- and ${lines.length - 10} more`] : [])].join("\n")).join("\n\n");
  return { count, subject: `Fairlead: ${count} ${count === 1 ? "thing" : "things"} for ${label(today)}`, body: `${body}\n\n${site ? `Open Fairlead: ${site}\n` : ""}You get this once a day when something is due. Turn it off in Settings.\n` };
}
