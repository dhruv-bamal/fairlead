import type { RoleFamily } from "./domain.ts";

const INDIA =
  /\b(india|bengaluru|bangalore|gurugram|gurgaon|noida|delhi|ncr|mumbai|pune|hyderabad|chennai|kolkata|ahmedabad|jaipur|kochi)\b/i;
const SENIOR =
  /\b(senior|sr|staff|principal|lead|manager|mgr|director|head|architect|vp|president|chief|ii|iii|iv|v|l[4-9]|[2-9])\b/i;
const JUNIOR = /\b(interns?|internship|graduate|grad|fresher|university|early career|associate|junior|jr|trainee|apprentice|sde ?-?(1|i))\b/i;

const FAMILIES: [RoleFamily, RegExp][] = [
  ["forward_deployed", /\bforward[ -]deployed\b|\bfde\b|\bdeployment (engineer|strategist)\b|\b(solutions|implementation) engineer\b/i],
  ["applied_ai", /\bapplied (ai|ml|scientist|research)\b/i],
  ["ai_engineer", /\b(ai|ml|llm|genai|nlp)\b|machine learning|generative/i],
  ["backend", /\bback[ -]?end\b|\bsoftware (development )?(engineer|engineering|developer)\b|\bsde\b|\bfull[ -]?stack\b|\bplatform engineer\b|\bpython (engineer|developer)\b|\bnode/i],
];
const NOT_ENGINEERING = /\b(sales|account|marketing|recruit|talent|legal|finance|design|content|writer|annotat|tutor|support|analyst|product manager|counsel|customer success|sdet|test|qa)/i;

export const isIndia = (location: string) => INDIA.test(location);
export const isJunior = (title: string) => JUNIOR.test(title);

export function roleFamily(title: string): RoleFamily | null {
  if (NOT_ENGINEERING.test(title)) return null;
  return FAMILIES.find(([, re]) => re.test(title))?.[0] ?? null;
}

/** Smallest number of years the text asks for, or null when it does not say. */
export function minYears(text: string): number | null {
  const found = [
    ...text.matchAll(/(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|—|to)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs?)\b(?!\s+(?:old|ago|in a row|bachelor|degree|college))/gi),
  ].map((m) => Number(m[1]));
  const years = found.filter((n) => n <= 20);
  return years.length ? Math.min(...years) : null;
}

export type Posting = {
  externalId: string;
  title: string;
  location: string;
  url: string;
  postedOn: string | null;
  description: string;
};

/** Cheap filter that runs before Claude, so no quota is spent on obvious misses. */
export function screenPosting(p: Pick<Posting, "title" | "location">): RoleFamily | null {
  if (!isIndia(p.location) && !/\bremote\b.*\b(global|anywhere|worldwide|apac|asia)\b/i.test(p.location)) return null;
  if (SENIOR.test(p.title) && !isJunior(p.title)) return null;
  return roleFamily(p.title);
}

export const MAX_YEARS = 2;
