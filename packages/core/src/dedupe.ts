const LEGAL = /\b(private|pvt|limited|ltd|inc|incorporated|llc|llp|corp|corporation|gmbh|technologies|technology|labs?|the)\b/g;
const CITY: Record<string, string> = { bangalore: "bengaluru", gurgaon: "gurugram", "new delhi": "delhi", bombay: "mumbai" };

const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();

export function companyKey(name: string): string {
  const base = squash(name.replace(/\.(ai|com|io|in|co|app|dev)$/i, ""));
  // "Sarvam AI" and "Sarvam" are written interchangeably in postings.
  return base.replace(LEGAL, " ").replace(/\s+/g, " ").trim().replace(/(?<=\S) ai$/, "") || base;
}

export function titleKey(title: string): string {
  return squash(title)
    .replace(/\b(internship|interns)\b/g, "intern")
    .replace(/\bsoftware development engineer\b|\bsoftware engineer\b|\bswe\b/g, "sde")
    .replace(/\bartificial intelligence\b/g, "ai")
    .replace(/\bmachine learning\b/g, "ml")
    .split(" ")
    .filter((w) => w && !["a", "an", "the", "and", "of", "for", "at"].includes(w))
    .sort()
    .join(" ");
}

export function cityKey(location: string | null | undefined): string {
  const first = squash((location ?? "").split(/[,;/|(]/)[0] ?? "");
  return CITY[first] ?? first;
}

/** Whether two postings are one role at one company. "Beacon Commerce Solutions" in an email is "Beacon" on its careers page. */
export function sameJob(a: { company: string; title: string }, b: { company: string; title: string }): boolean {
  const [x, y, title] = [companyKey(a.company), companyKey(b.company), titleKey(a.title)];
  return !!x && !!y && !!title && title === titleKey(b.title) && (`${x} `.startsWith(`${y} `) || `${y} `.startsWith(`${x} `));
}

export const dedupeKey = (company: string, title: string, location: string | null | undefined) =>
  `${companyKey(company)}|${titleKey(title)}|${cityKey(location)}`;
