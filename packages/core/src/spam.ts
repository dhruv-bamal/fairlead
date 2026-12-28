import { normalText } from "./evidence.ts";
import type { Mail, MailClaim, MailJob } from "./mail.ts";
import { domainOf, fitsCompany, HIRING_SENDERS, linkTo, mentions, under } from "./senders.ts";

/** What earlier emails and your own choices say about a sender. */
export type SenderHistory = {
  /** Companies that confirmed an application of yours. */
  applied: string[];
  /** Every recent email about a job, this one included. */
  mails: { from: string; subject: string }[];
  /** Addresses you marked yourself. */
  spam: string[];
  fine: string[];
};
export const NO_HISTORY: SenderHistory = { applied: [], mails: [], spam: [], fine: [] };

const FREE_MAIL = ["gmail.com", "googlemail.com", "yahoo.com", "yahoo.in", "yahoo.co.in", "outlook.com", "hotmail.com", "live.com", "rediffmail.com", "protonmail.com", "proton.me", "icloud.com", "zohomail.in"];
/** Job sites write about companies that are not their own. */
const JOB_SITES = ["linkedin.com", "naukri.com", "internshala.com", "indeed.com", "indeedemail.com", "unstop.com", "unstop.news", "glassdoor.com", "foundit.in", "hirist.tech", "hirist.com", "ycombinator.com", "workatastartup.com"];

const FEE = "(?:fees?|charges?|deposit)";
const RUPEES = "(?:₹|\\brs\\b|\\binr\\b|\\$)\\s?\\d";
const MONEY = [
  new RegExp(`\\b(?:registration|membership|enrol?lment|processing|training|onboarding|joining|application|security|verification|certificat(?:e|ion)|program(?:me)?|course|internship|refundable|admission|documentation|kit|laptop) ${FEE}\\b`, "i"),
  new RegExp(`\\b(?:fees?|charges?|deposit|payment) of (?:just |only )?${RUPEES}`, "i"),
  new RegExp(`\\bpay (?:(?:a|an|the|only|just|us|nominal|small|one[- ]time|refundable) ){0,3}(?:${RUPEES}|${FEE}\\b|amount\\b)`, "i"),
];
/** "We never ask for a registration fee" is the opposite of asking for one. */
const DENIED = /\b(?:no|not|never|without|free|waived|nor|neither|don['’]?t|doesn['’]?t|won['’]?t|beware|fraud\w*|scam\w*|zero)\b/i;
const sentences = (text: string) => text.replace(/\brs\.\s*/gi, "rs ").replace(/\bnon?t?[- ]refundable\b/gi, "").replace(/[^\S\n]+/g, " ").split(/(?<=[.!?])\s+|\n+/);
export const asksForMoney = (text: string) => sentences(text).some((s) => MONEY.some((m) => m.test(s)) && !DENIED.test(s));

const NUMBER = /\b(?:call|dial|whats\s?app|telegram|text|message|ping|contact)\b[\s\S]{0,120}?(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)|\bwa\.me\/|\bt\.me\//i;
const DOUBTS = { mass: "It could have been sent to anyone: it does not say which application it is about", posing: "Claude doubts that the sender belongs to the company it names", course: "It is selling a course or a program" } as const;
const CHECKED = ["interview", "assessment", "offer", "reply"];

/**
 * Looks for signs of a fake invitation. One request for money is enough. Any other sign can be innocent on its own,
 * so it takes two, and none of them counts against a sender you have a reason to know.
 */
export function spamCheck(claim: MailClaim | undefined, m: Mail, jobs: MailJob[], history: SenderHistory): { spam: boolean; signs: string[] } {
  if (!claim || !CHECKED.includes(claim.kind)) return { spam: false, signs: [] };
  const domain = domainOf(m.from_email);
  const text = `${m.subject}\n${m.text}`;
  const service = HIRING_SENDERS.some((s) => under(domain, s));
  const site = JOB_SITES.some((s) => under(domain, s));
  const free = FREE_MAIL.includes(domain);
  const company = claim.company && mentions(`${m.from_name}\n${text}`, claim.company) ? claim.company : null;
  const fits = !!company && fitsCompany(domain, company);

  const close = m.sender_ok && jobs.some((j) => ["person", "domain"].includes(linkTo(m, j) ?? ""));
  const known = close || (m.sender_ok && (service || site || (fits && history.applied.some((a) => fitsCompany(domain, a)))));
  if (!service && !site && history.spam.includes(m.from_email)) return { spam: true, signs: ["You marked this sender as spam"] };

  const doubt = claim.doubt && claim.doubt.words.length > 7 && normalText(text).includes(normalText(claim.doubt.words)) ? claim.doubt : null;
  const money = asksForMoney(text) || (doubt?.why === "money" && /\b(?:fees?|pay|payment|deposit|charges?|rs|inr)\b|₹/i.test(doubt.words) && !DENIED.test(doubt.words));
  const signs = money ? ["It asks you to pay. A real job does not cost money"] : [];
  if (!known) {
    if (company && free) signs.push(`It speaks for ${company} from a personal ${domain} address`);
    else if (company && !fits) signs.push(`It speaks for ${company} but was sent from ${domain}`);
    const copies = history.mails.filter((x) => x.from === m.from_email && normalText(x.subject) === normalText(m.subject)).length;
    if (copies > 2) signs.push(`The same email came ${copies} times`);
    if (NUMBER.test(text)) signs.push("It asks you to call or message a phone number");
    if (!m.sender_ok) signs.push("Gmail could not confirm the sender");
    if (doubt && doubt.why !== "money" && !(doubt.why === "posing" && company && !fits)) signs.push(DOUBTS[doubt.why]);
  }
  return { spam: !history.fine.includes(m.from_email) && ((money && !close) || (!known && signs.length > 1)), signs };
}
