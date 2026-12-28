import { companyKey } from "./dedupe.ts";
import type { MailJob } from "./mail.ts";

/** Services that send hiring emails for many companies. */
export const HIRING_SENDERS = ["greenhouse.io", "greenhouse-mail.io", "lever.co", "ashbyhq.com", "smartrecruiters.com", "workable.com", "workablemail.com", "myworkday.com", "myworkdayjobs.com", "icims.com", "keka.com", "kekamail.com", "darwinbox.in", "darwinbox.com", "zohorecruit.com", "zohorecruitmail.com", "zohorecruit.in", "freshteam.com", "recruitee.com", "teamtailor-mail.com", "teamtailor.com", "breezy.hr", "bamboohr.com", "rippling.com", "gem.com", "hackerrank.com", "hackerrankforwork.com", "hackerearth.com", "codesignal.com", "mettl.com", "hirevue.com", "testgorilla.com", "instahyre.com", "cutshort.io", "wellfound.com"];
/** A company page on one of these does not make every email from it a company email. */
const SHARED = ["linkedin.com", "github.com", "github.io", "notion.site", "google.com", "gmail.com", "ycombinator.com", "wellfound.com", "medium.com", "naukri.com", "internshala.com"];

export const domainOf = (email: string) => email.split("@")[1]?.toLowerCase() ?? "";
export const under = (domain: string, parent: string) => !!parent && (domain === parent || domain.endsWith(`.${parent}`));
const siteOf = (website: string | null) => {
  try {
    const host = website ? new URL(website).hostname.replace(/^www\./, "").toLowerCase() : "";
    return SHARED.some((s) => under(host, s)) ? "" : host;
  } catch {
    return "";
  }
};
export const words = (s: string) => ` ${s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim()} `;
/** Company names change, as in "Wayground (formerly Quizizz)", so each name counts. */
const partsOf = (company: string) => company.split(/\(|\)|\bformerly\b|\/|,/i);
const namesOf = (company: string) => partsOf(company).map((n) => companyKey(n.trim())).filter((n) => n.length > 2);
const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "kiran-systems.in" for Kiran Systems. Anyone can buy such a name, so it only suggests a job. */
const namedAddress = (domain: string, company: string) => {
  const labels = domain.split(".").slice(0, -1).map(letters);
  return [...namesOf(company), ...partsOf(company)].map(letters).some((n) => n.length > 2 && labels.includes(n));
};
/** Kinder than namedAddress, because it is only used to doubt an email: "tcs.com" and "tatacareers.in" both fit Tata Consultancy Services. */
export const fitsCompany = (domain: string, company: string) => {
  const labels = domain.split(".").slice(0, -1).map(letters);
  return namedAddress(domain, company) || partsOf(company).map((n) => n.trim()).filter(Boolean).some((name) => {
    const [joined, first] = [letters(name), letters(name.split(/\s+/)[0]!)];
    const initials = name.split(/[\s-]+/).map((w) => letters(w)[0] ?? "").join("");
    return labels.some((l) => l === joined || (l.length > 3 && joined.includes(l)) || (first.length > 3 && l.includes(first)) || (initials.length > 2 && l === initials));
  });
};
/** The company's name appears in the text as whole words. */
export const mentions = (text: string, company: string) => namesOf(company).some((n) => words(text).includes(` ${n} `));

export type Link = "person" | "domain" | "service" | "name";
/** How an email is tied to a saved job, strongest first. */
export function linkTo(m: { from_email: string; from_name: string; subject: string; text: string }, job: MailJob): Link | null {
  const domain = domainOf(m.from_email);
  if (job.people.includes(m.from_email)) return "person";
  if (under(domain, siteOf(job.website))) return "domain";
  const service = HIRING_SENDERS.some((s) => under(domain, s));
  if (!service && namedAddress(domain, job.company)) return "name";
  const inText = words(`${m.from_name}\n${m.subject}\n${m.text}`);
  if (!namesOf(job.company).some((n) => inText.includes(` ${n} `))) return null;
  return service ? "service" : "name";
}
