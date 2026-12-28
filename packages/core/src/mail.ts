import { z } from "zod";
import { companyKey } from "./dedupe.ts";
import type { Stage } from "./domain.ts";
import { normalText } from "./evidence.ts";
import { timeIn } from "./interview.ts";

export const MAIL_KINDS = {
  confirmation: "Application received", reply: "Reply", rejection: "Rejection",
  interview: "Interview invitation", assessment: "Assessment", offer: "Offer",
} as const;
export type MailKind = keyof typeof MAIL_KINDS;

export type MailHeader = { id: string; thread: string; from_name: string; from_email: string; subject: string; snippet: string; received_at: string; sender_ok: boolean; bulk: boolean };
export type Mail = MailHeader & { text: string };
export type MailJob = { id: string; title: string; company: string; website: string | null; stage: Stage; people: string[]; wrote_to: string[] };

/** Services that send hiring emails for many companies. */
const HIRING_SENDERS = ["greenhouse.io", "greenhouse-mail.io", "lever.co", "ashbyhq.com", "smartrecruiters.com", "workable.com", "workablemail.com", "myworkday.com", "myworkdayjobs.com", "icims.com", "keka.com", "kekamail.com", "darwinbox.in", "darwinbox.com", "zohorecruit.com", "zohorecruitmail.com", "zohorecruit.in", "freshteam.com", "recruitee.com", "teamtailor-mail.com", "teamtailor.com", "breezy.hr", "bamboohr.com", "rippling.com", "gem.com", "hackerrank.com", "hackerrankforwork.com", "hackerearth.com", "codesignal.com", "mettl.com", "hirevue.com", "testgorilla.com", "instahyre.com", "cutshort.io", "wellfound.com"];
/** A company page on one of these does not make every email from it a company email. */
const SHARED = ["linkedin.com", "github.com", "github.io", "notion.site", "google.com", "gmail.com", "ycombinator.com", "wellfound.com", "medium.com", "naukri.com", "internshala.com"];

/** Addresses that do not take an answer. */
export const noReply = (email: string) => /(?:^|[._+-])(?:no|do-?not|donot)[._-]?reply/i.test(email);

const domainOf = (email: string) => email.split("@")[1]?.toLowerCase() ?? "";
const under = (domain: string, parent: string) => !!parent && (domain === parent || domain.endsWith(`.${parent}`));
const siteOf = (website: string | null) => {
  try {
    const host = website ? new URL(website).hostname.replace(/^www\./, "").toLowerCase() : "";
    return SHARED.some((s) => under(host, s)) ? "" : host;
  } catch {
    return "";
  }
};
const words = (s: string) => ` ${s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim()} `;
/** Company names change, as in "Wayground (formerly Quizizz)", so each name counts. */
const partsOf = (company: string) => company.split(/\(|\)|\bformerly\b|\/|,/i);
const namesOf = (company: string) => partsOf(company).map((n) => companyKey(n.trim())).filter((n) => n.length > 2);
const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "kiran-systems.in" for Kiran Systems. Anyone can buy such a name, so it only suggests a job. */
const namedAddress = (domain: string, company: string) => {
  const labels = domain.split(".").slice(0, -1).map(letters);
  return [...namesOf(company), ...partsOf(company)].map(letters).some((n) => n.length > 2 && labels.includes(n));
};

/** "Asha Rao <asha@x.example>" and its variations. */
export function parseSender(raw: string): { from_name: string; from_email: string } {
  const m = raw.match(/^\s*"?([^"<]*?)"?\s*<([^<>\s]+@[^<>\s]+)>\s*$/);
  const email = (m?.[2] ?? raw).trim().toLowerCase();
  return { from_name: (m?.[1] ?? "").trim().slice(0, 200), from_email: z.email().safeParse(email).success ? email : "" };
}

/** Gmail records whether the sender is really who the address says. It writes its own line first, so later copies are ignored. */
export function senderOk(results: string | undefined, from: string): boolean {
  if (!results || !/^\s*mx\.google\.com\b/i.test(results)) return false;
  if (/\bdmarc=pass\b/i.test(results)) return true;
  if (/\bdmarc=fail\b/i.test(results)) return false;
  const signer = results.match(/\bdkim=pass[^;]*header\.[id]=@?([a-z0-9.-]+)/i)?.[1]?.toLowerCase() ?? "";
  return signer.includes(".") && (under(domainOf(from), signer) || under(signer, domainOf(from)));
}

/** Codes, passwords and money never go to Claude, whoever sent them. */
const PRIVATE = /\b(otp|one[- ]time (?:password|code|pin)|verification code|security code|login code|passcode|password|sign[- ]?in attempt|new (?:login|sign[- ]?in)|debited|credited|upi|(?:account|card|bank) statement|invoice|payment (?:received|due|of)|order (?:placed|shipped|delivered))\b/i;
/** Test emails often carry a login. Claude does not need it. */
export const hideCodes = (text: string) => text.replace(/\b(password|passcode|pin|otp|(?:access|login|security|verification|invite) code)(\s*(?:is|:|-|=)\s*|\s+)(?=\S*[\d@#$%!])\S+/gi, "$1 [removed]");
const ALERTS = /\b(job alerts?|jobs? (?:for you|matching|near you|you may|you might|in your)|new jobs|(?:new|more|similar|recommended|latest|top) (?:jobs|internships|openings|roles)|\d+\+? (?:new )?(?:jobs|internships|openings)|recommended for you|newsletter|webinar|weekly digest|is hiring|are hiring|apply now|last (?:day|chance) to apply)\b/i;
const HIRING = /\b(your application|your candidature|your profile|application (?:was |has been |is )?(?:received|submitted|sent|update|status)|thank(?:s| you) for (?:applying|your (?:application|interest))|applied (?:for|to)|interview|assessment|coding (?:test|challenge|round)|online test|take[- ]home|assignment|shortlisted|next (?:step|round)s?|hiring (?:team|manager|process)|recruit(?:er|ment|ing)|talent (?:team|acquisition)|offer letter|not (?:be )?moving forward|other candidates)\b/i;

type Link = "person" | "domain" | "service" | "name";
/** How an email is tied to a saved job, strongest first. */
function linkTo(m: { from_email: string; from_name: string; subject: string; text: string }, job: MailJob): Link | null {
  const domain = domainOf(m.from_email);
  if (job.people.includes(m.from_email)) return "person";
  if (under(domain, siteOf(job.website))) return "domain";
  const service = HIRING_SENDERS.some((s) => under(domain, s));
  if (!service && namedAddress(domain, job.company)) return "name";
  const inText = words(`${m.from_name}\n${m.subject}\n${m.text}`);
  if (!namesOf(job.company).some((n) => inText.includes(` ${n} `))) return null;
  return service ? "service" : "name";
}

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

/** Sites that send the confirmation for a company, so their own name is not the company. */
const RELAYS = /^(?:wellfound|linkedin|indeed|naukri|internshala|instahyre|cutshort|glassdoor|unstop|hirist|foundit|keka|greenhouse|lever|ashby|workday)\b/i;
const ROLE = "(?:role|position|opening|vacancy|job)";
const NAME = "([A-Z0-9][\\w&.'’-]*(?: (?:(?:of|and|the) )?[A-Z0-9&][\\w&.'’-]*){0,5})";
const COMPANY = [
  /\bapplication (?:to|with) (.{2,80}?)(?= (?:was|has|is|successfully|submitted|received|for)\b|[,;:!?|]| [-–] |$)/i,
  new RegExp(`\\b${ROLE} (?:at|with) ${NAME}`),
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
  const first = (patterns: RegExp[], ok: (s: string) => boolean) => patterns.flatMap((p) => [e.quote ?? "", e.subject, e.summary].map((t) => tidy(t.match(p)?.[1]))).find((s) => s.length > 1 && ok(s)) ?? "";
  const sender = tidy(e.from_name.replace(/\b(?:pvt|private|ltd|limited|inc|llp)\b\.?/gi, "").replace(/\b(?:hiring|recruit(?:ing|ment)|talent|acquisition|careers?|hr|people|jobs?|team|no-?reply)\b/gi, ""));
  const company = first(COMPANY, (s) => !RELAYS.test(s)) || (RELAYS.test(sender) ? "" : sender);
  const title = first(TITLE, (s) => !NOT_TITLE.test(s) && normalText(s) !== normalText(company));
  return { company, title: title.replace(/^interview\s*[-–:]\s*/i, "") };
}

export type MailRow = {
  gmail_id: string; thread_id: string; received_at: string; kind: MailKind | "other"; clear: boolean;
  from_name?: string; from_email?: string; subject?: string; summary?: string; quote?: string | null;
  application_id?: string | null; proposed_stage?: Stage | null; event_on?: string | null; event_words?: string | null; event_time?: string | null; reasons?: string[];
};

/** Turns Claude's reading into a row. Anything code cannot confirm becomes a reason for you to look. */
export function gradeMail(claim: MailClaim | undefined, m: Mail, jobs: MailJob[]): MailRow {
  const base = { gmail_id: m.id, thread_id: m.thread, received_at: m.received_at };
  if (claim?.kind === "other") return { ...base, kind: "other", clear: false };
  const kind: MailKind = claim?.kind ?? "reply";
  const reasons: string[] = [];
  const body = normalText(`${m.subject}\n${m.text}`);
  const quote = claim?.quote ?? "";
  const quoted = quote.length > 7 && body.includes(normalText(quote));

  const linked = jobs.flatMap((job) => { const how = linkTo(m, job); return how ? [{ job, how }] : []; });
  const pick = linked.find((l) => l.job.id === claim?.application_id) ?? (linked.length === 1 ? linked[0] : undefined);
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
    proposed_stage: forward ? target : null, event_on: dated ? claim!.event!.date : null, event_words: heard ? said : null, event_time: dated ? timeIn(said) : null, reasons,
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
