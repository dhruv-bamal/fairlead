import { z } from "zod";
import { canonicalUrl } from "./canonical.ts";
import { companyKey } from "./dedupe.ts";
import type { Profile } from "./domain.ts";
import { normalText } from "./evidence.ts";
import { numbersIn, onlyExposure, resumeFromProfile, resumeText, shallowTerms, unsupported } from "./resume.ts";

const text = (n: number) => z.string().max(n);

// --------------------------------------------------------------- company research
export const TOPICS = {
  business: "Product and business",
  technology: "Technology",
  hiring: "Hiring process",
  reviews: "Employee opinions",
  red_flags: "Possible red flags",
} as const;
export type Topic = keyof typeof TOPICS;
export const CONTACT_KINDS = { founder: "Founder", hiring_manager: "Hiring manager", recruiter: "Recruiter", employee: "Employee" } as const;
export type ContactKind = keyof typeof CONTACT_KINDS;
const kinds = z.enum(Object.keys(CONTACT_KINDS) as [ContactKind, ...ContactKind[]]);

/** What Claude may claim about a company. Links are plain text here, because one bad link should not lose the whole answer. */
export const dossierClaim = z.object({
  facts: z.array(z.object({
    topic: z.enum(Object.keys(TOPICS) as [Topic, ...Topic[]]),
    text: text(400).describe("One fact in your own words"),
    quote: text(240).describe("Exact words from the source that support it"),
    source_url: text(1000),
  })).max(30),
  people: z.array(z.object({
    name: text(120), title: text(160), kind: kinds,
    profile_url: text(1000).nullish().describe("Only a link you saw in a result or page"),
    email: text(200).nullish().describe("Only an address printed on a public page. Never guess one"),
    source_url: text(1000).describe("Where you saw this person named with this company"),
  })).max(8),
  not_found: z.array(text(160)).max(6).describe("What you looked for and could not find"),
});
export type DossierClaim = z.infer<typeof dossierClaim>;

/** What the worker itself saw: pages it opened, raw results from the search tool, and links Claude read. */
export type Seen = { visited?: Set<string>; pages: Map<string, { text: string; links: string[] }>; hits: { url: string; title: string; text: string; summary?: string }[] };
export type Fact = { topic: Topic; text: string; quote: string | null; source_url: string; status: "verified" | "estimated" };
export type Person = { name: string; title: string; kind: ContactKind; profile_url: string | null; email: string | null; source_url: string; status: "verified" | "estimated" };
/** unconfirmed: a page that was read for a warning or opinion, but whose exact words code could not find. Only the link is kept. */
export type Dossier = { facts: Fact[]; not_found: string[]; dropped: number; unconfirmed: { topic: Topic; source_url: string }[] };

export const linkKey = (raw: string): string | null => {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? canonicalUrl(raw) : null;
  } catch {
    return null;
  }
};

/**
 * Keeps only what can be traced. A fact is verified when its quote and figures are on a page the worker opened.
 * A person must be named together with the company, and a link or address must have been seen exactly.
 */
export function gradeDossier(claim: DossierClaim, company: string, seen: Seen): { dossier: Dossier; people: Person[]; dropped: string[] } {
  const dropped: string[] = [];
  const unconfirmed: Dossier["unconfirmed"] = [];
  const at = (url: string) => {
    const key = linkKey(url);
    return { key, page: key ? seen.pages.get(key) : undefined, hits: key ? seen.hits.filter((h) => linkKey(h.url) === key) : [] };
  };
  const facts = claim.facts.flatMap((f): Fact[] => {
    const { key, page, hits } = at(f.source_url);
    const quote = normalText(f.quote);
    const onPage = quote.length > 7 && !!page && normalText(page.text).includes(quote);
    // A word or two proves little, and a figure must be on the page itself.
    const figures = page ? new Set(numbersIn(page.text)) : new Set<string>();
    const proven = onPage && quote.split(" ").length >= 4 && numbersIn(f.text).every((n) => figures.has(n));
    const inResult = quote.length > 7 && hits.some((h) => normalText(`${h.title} ${h.text}`).includes(quote));
    // Opinions and warnings can do harm when wrong, so they need their exact words.
    const strict = f.topic === "reviews" || f.topic === "red_flags";
    if (!key || !(onPage || inResult || (!strict && (page || hits.length)))) {
      dropped.push(`${f.text.slice(0, 160)} (its source does not show this)`);
      // Dropping a warning silently would make a company look better than it is, so you get the page to read.
      if (key && strict && (page || hits.length || seen.visited?.has(key)) && !unconfirmed.some((u) => u.topic === f.topic && u.source_url === f.source_url)) unconfirmed.push({ topic: f.topic, source_url: f.source_url });
      return [];
    }
    return [{ topic: f.topic, text: f.text, quote: onPage || inResult ? f.quote : null, source_url: f.source_url, status: proven ? "verified" : "estimated" }];
  });

  const employer = ` ${companyKey(company)} `;
  const names = (body: string, name: string) => normalText(body).includes(normalText(name)) && ` ${normalText(body).replace(/[^a-z0-9]+/g, " ")} `.includes(employer);
  const everything = [...[...seen.pages.values()].flatMap((p) => [p.text, ...p.links]), ...seen.hits.map((h) => h.text)].join("\n").toLowerCase();
  const linked = new Set([...seen.pages.values()].flatMap((p) => p.links.map(linkKey)));
  const people = claim.people.flatMap((p): Person[] => {
    const { key, page, hits } = at(p.source_url);
    // A page on the company's own site need not repeat the company name beside each person.
    const onPage = !!page && normalText(page.text).includes(normalText(p.name)) && (names(page.text, p.name) || new URL(p.source_url).hostname.replace(/[^a-z0-9]/g, "").includes(employer.replace(/ /g, "")));
    const inResult = hits.some((h) => names(`${h.title} ${h.text}`, p.name));
    if (!key || p.name.trim().length < 3 || !(onPage || inResult)) {
      dropped.push(`${p.name} (no public page seen that names them with ${company})`);
      return [];
    }
    const profile = p.profile_url ? linkKey(p.profile_url) : null;
    const profileSeen = profile && (linked.has(profile) || seen.hits.some((h) => linkKey(h.url) === profile && normalText(`${h.title} ${h.text}`).includes(normalText(p.name))));
    const email = p.email?.trim().toLowerCase();
    const emailSeen = email && z.email().safeParse(email).success && new RegExp(`(^|[^a-z0-9._%+-])${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9-])`).test(everything);
    if (email && !emailSeen) dropped.push(`An email address for ${p.name} (not printed on any page seen)`);
    return [{ name: p.name.trim(), title: p.title.trim(), kind: p.kind, profile_url: profileSeen ? p.profile_url! : null, email: emailSeen ? email : null, source_url: p.source_url, status: onPage ? "verified" : "estimated" }];
  });
  return { dossier: { facts, not_found: claim.not_found, dropped: dropped.length, unconfirmed }, people, dropped };
}

// ------------------------------------------------------------------ posting age
/** Openings older than this are often filled or kept open all year. */
export const OLD_POSTING_DAYS = 60;
export const postingAge = (postedOn: string | null, today: string): number | null => (postedOn ? Math.max(0, Math.round((Date.parse(today) - Date.parse(postedOn)) / 86_400_000)) : null);

// ------------------------------------------------------------ application strategy
export const ROUTES = ["direct_application", "referral", "recruiter_outreach", "hiring_manager_outreach", "founder_outreach"] as const;
export const PURPOSES = {
  cold_email: { label: "Email", channel: "email" },
  linkedin_note: { label: "LinkedIn invitation note", channel: "linkedin" },
  linkedin_message: { label: "LinkedIn message", channel: "linkedin" },
  referral_request: { label: "Referral request", channel: "linkedin" },
  follow_up: { label: "Follow-up", channel: "email" },
  reply: { label: "Reply", channel: "email" },
} as const;
export type Purpose = keyof typeof PURPOSES;
/** LinkedIn's limit for a free account. Premium accounts get 300. */
export const NOTE_LIMIT = 200;

const wording = { subject: text(120).describe("Email subject; empty for LinkedIn"), body: text(1600).describe("No greeting and no sign-off; both are added later"), follow_up: text(700).describe("One polite follow-up, also without greeting or sign-off") };
export const strategyClaim = z.object({
  routes: z.array(z.object({ route: z.enum(ROUTES), why: text(300) })).min(1).max(3).describe("In the order to use them"),
  summary: text(600),
  risks: z.array(text(240)).max(4),
  steps: z.array(z.object({ text: text(220), kind: z.enum(["check", "prepare", "resume", "apply", "message"]), in_days: z.number().int().min(0).max(30) })).min(2).max(8),
  messages: z.array(z.object({
    purpose: z.enum(["cold_email", "linkedin_note", "linkedin_message", "referral_request"]),
    contact_id: text(60).nullable().describe("The id of a listed person, or null when you know nobody by name"),
    ...wording, follow_up_in_days: z.number().int().min(2).max(14),
  })).max(4),
});
export type StrategyClaim = z.infer<typeof strategyClaim>;
export const repairClaim = z.object({ messages: z.array(z.object({ index: z.number().int().min(0).max(9), ...wording })).max(4) });
export type RepairClaim = z.infer<typeof repairClaim>;

/** A part Claude left for you, such as [times you are free]. The database refuses to approve a message that still has one. */
export const BLANK = /\[[^\]\n]{1,200}\]/;
export type Flag = { line: string; reason: string };
export type DraftContact = { id: string; name: string };
export type DraftContext = {
  profile: Profile; company: string; title: string; applyUrl: string; contacts: DraftContact[];
  /** Everything known about the job and company, for checking what a draft says about them. */
  facts: string;
  /** Skills the posting asks for. */
  skills: string[];
};
export type Draft = { purpose: Purpose; channel: string; contact_id: string | null; subject: string; body: string; flags: Flag[]; wait_days: number | null; follow_up: { subject: string; body: string; flags: Flag[]; wait_days: number } | null };
export type Plan = {
  detail: { routes: StrategyClaim["routes"]; summary: string; risks: string[] };
  tasks: { text: string; kind: string; due_on: string }[];
  messages: Draft[];
};

const FIRST_PERSON = /\b(I|my|me|mine)\b/;
const DONE = /\b(built|build|made|created|developed|designed|implemented|engineered|wrote|written|shipped|deployed|led|won|ran|solved|trained|used|using|worked|working (?:on|with|at)|work (?:on|with|at)|experience|know(?! (?:if|whether|how))|familiar|skilled|proficient|published|contributed|interned|handled|improved|reduced|automated|managed)\b/i;
const OUTWARD = /\b(saw|noticed|read|interest(?:ed)?|keen|excited|curious|love|like|would|could|can|may|might|hope|understand|appl(?:y|ied|ying)|reaching|writing|wondering|learn(?:ing)?|not|ask|asking|know|thank|thanks|share|send|help|available|free)\b/i;
/** Admitting a gap is honest, so it is not checked as a claim. */
const GAP = /\b(?:have not|haven['’]t|have never|do not|don['’]t|not yet|new to)\b(?! only)/i;
/** Ordinary capitalised words in a message. They are not claims about anything. */
const COMMON = "I AI API GitHub LinkedIn India CV PDF PPO Thanks Monday Tuesday Wednesday Thursday Friday";
const LINK = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|ai|io|dev|in|co|app|org|net|me)\b(?:\/\S*)?/gi;
const bare = (url: string) => url.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[).,;:!?]+$/, "").replace(/\/$/, "");

/**
 * Marks lines that say more than is known. What a draft says about you must come from your profile;
 * what it says about them must come from the posting or the research. It cannot judge tone or meaning.
 */
export function checkDraft(body: string, c: DraftContext): Flag[] {
  const p = c.profile;
  const people = c.contacts.map((x) => x.name).join(" ");
  const mine = [resumeText(resumeFromProfile(p)), ...p.education.flatMap((e) => [e.school, e.degree, e.period, e.result]), ...p.projects.map((x) => x.period), ...p.preferences.roles, p.preferences.graduation_year ?? "", p.location, p.name, c.company, c.title, people, COMMON].join("\n");
  const all = `${mine}\n${c.facts}`;
  const allowed = [c.applyUrl, ...p.links.map((l) => l.url), ...p.projects.map((x) => x.url)].filter(Boolean).map(bare);
  const shallow = shallowTerms(p);
  const known = p.skills.flatMap((s) => s.items);
  const flags: Flag[] = [];
  for (const raw of body.split(/(?<=[.!?\]])\s+(?=[A-Z[])|(?<=[.!?])\s+|\n+/)) {
    const line = raw.trim();
    if (!line) continue;
    const link = (line.match(LINK) ?? []).find((u) => !allowed.includes(bare(u)) && !c.facts.toLowerCase().includes(bare(u).split("/")[0]!));
    const stranger = link ?? (line.match(/https?:\/\/\S+/g) ?? []).find((u) => !allowed.includes(bare(u)));
    const words = line.replace(LINK, " ");
    const hidden = p.projects.find((x) => x.ai_assisted && normalText(line).includes(normalText(x.name)) && !/\bAI\b/.test(body));
    const aboutMe = !GAP.test(words) && ((FIRST_PERSON.test(words) && (DONE.test(words) || !OUTWARD.test(words))) || new RegExp(`^${DONE.source}`, "i").test(words));
    const reason = stranger ? `The link ${bare(stranger)} is not one of yours`
      : hidden ? "It hides that AI tools were used"
      : aboutMe ? (onlyExposure(words, shallow) ?? unsupported(words, mine, c.skills, known))
      : unsupported(words, all, [], [], { inflated: false });
    if (reason) flags.push({ line, reason: aboutMe || stranger || hidden ? reason : reason.replace("is not in your profile here", "is not in the posting or the research") });
  }
  return flags;
}

const strip = (s: string) =>
  s.trim().replace(/^(?:hi|hello|hey|dear)\b[^\n,!]{0,60}[,!]\s*/i, "").replace(/\n+\s*(?:best regards|kind regards|warm regards|best|regards|thanks|thank you|sincerely|cheers)\s*[,.!]?\s*(?:\n[^\n]{0,60})?\s*$/i, "").trim();

/** Adds the greeting and signature in code, so Claude never sees or writes your name or links. */
export function composeMessage(purpose: Purpose, body: string, contact: DraftContact | undefined, p: Profile): string {
  const first = contact ? contact.name.trim().split(/\s+/)[0]! : "[name]";
  const clean = strip(body);
  if (purpose === "linkedin_note") return `Hi ${first}, ${clean.replace(/\s+/g, " ")}`;
  const links = p.links.filter((l) => /github|linkedin/i.test(l.url)).map((l) => l.url);
  return [`Hi ${first},`, clean, ["Best regards,", p.name, ...(PURPOSES[purpose].channel === "email" ? links : [])].join("\n")].join("\n\n");
}

const later = (today: string, days: number) => new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);

/** Turns Claude's plan into dated steps and checked drafts. */
export function buildPlan(claim: StrategyClaim, c: DraftContext, today: string, deadline: string | null): Plan {
  const cap = deadline && deadline >= today ? deadline : null;
  const draft = (purpose: Purpose, body: string, contact: DraftContact | undefined) => {
    const clean = strip(body);
    return { body: composeMessage(purpose, clean, contact, c.profile), flags: checkDraft(clean, c) };
  };
  const routes = claim.routes.filter((r, i, a) => a.findIndex((x) => x.route === r.route) === i);
  return {
    detail: { routes, summary: claim.summary, risks: claim.risks },
    tasks: claim.steps
      .map((s) => ({ text: s.text.trim(), kind: s.kind, due_on: later(today, s.in_days) }))
      .map((s) => (cap && s.due_on > cap ? { ...s, due_on: cap } : s))
      .sort((a, b) => a.due_on.localeCompare(b.due_on)),
    messages: claim.messages.map((m) => {
      const contact = c.contacts.find((x) => x.id === m.contact_id);
      const { channel } = PURPOSES[m.purpose];
      const subject = channel === "email" ? m.subject.trim() : "";
      const main = draft(m.purpose, m.body, contact);
      const next = m.follow_up.trim() ? draft("follow_up", m.follow_up, contact) : null;
      return {
        purpose: m.purpose, channel, contact_id: contact?.id ?? null, subject, body: main.body, wait_days: null,
        flags: [...checkDraft(subject, c), ...main.flags],
        follow_up: next && { subject: subject && `Re: ${subject}`, body: channel === "email" ? next.body : composeMessage("linkedin_message", m.follow_up, contact, c.profile), flags: next.flags, wait_days: m.follow_up_in_days },
      };
    }),
  };
}
