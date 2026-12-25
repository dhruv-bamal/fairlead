import { EVIDENCE_FIELDS, type Evidence, type EvidenceField, type OpportunityClaim } from "./domain.ts";

/** Same letters, same text: ignores case, spacing and curly punctuation. */
export const normalText = (s: string) =>
  s.toLowerCase().normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/[\u2010-\u2015]/g, "-").replace(/\s+/g, " ").trim();

const present: Record<EvidenceField, (c: OpportunityClaim) => boolean> = {
  compensation: (c) => c.comp_min != null || c.comp_max != null,
  posted_on: (c) => !!c.posted_on,
  deadline_on: (c) => !!c.deadline_on,
  experience: (c) => c.experience_min_years != null || !!c.experience_text,
  eligibility: (c) => !!c.eligibility,
  ppo: (c) => c.ppo !== "unknown",
  location: (c) => !!c.location,
};

/**
 * Finds a sentence that mentions a pre-placement offer. "PPO" alone is ambiguous: in AI postings it is
 * usually a training algorithm and in US postings a health plan, so it needs hiring words around it.
 */
export function findPpo(pageText: string): string | null {
  for (const sentence of pageText.split(/(?<=[.!?])\s+|\n+/)) {
    const at = sentence.search(/pre-?\s?placement offer|\bPPOs?\b/i);
    if (at < 0 || /\b(no|not|without|never)\b|n['\u2019]t\b/i.test(sentence)) continue;
    const spelledOut = /pre-?\s?placement offer/i.test(sentence);
    const hiring = /\bintern|full[- ]time|conver(t|sion)|performance/i.test(sentence);
    const other = /insurance|medical|dental|health|\b(DPO|GRPO|RLHF|SFT)\b|reinforcement|proximal|policy/i.test(sentence);
    if (spelledOut || (hiring && !other)) return sentence.slice(Math.max(0, at - 90), at + 110).trim();
  }
  return null;
}

/**
 * Claude's word is never enough for "verified". A field is verified only when its
 * supporting quote really appears in page text that the worker fetched itself, from apply_url.
 */
export function gradeEvidence(claim: OpportunityClaim, pageText: string | null, authoritative: EvidenceField[] = []): Evidence {
  const page = pageText ? normalText(pageText) : "";
  const out: Evidence = {};
  for (const field of EVIDENCE_FIELDS) {
    const quote = claim.quotes[field];
    if (!present[field](claim)) out[field] = { status: "unavailable" };
    else if (authoritative.includes(field)) out[field] = { status: "verified", source_url: claim.apply_url };
    else if (quote && page.includes(normalText(quote))) out[field] = { status: "verified", quote, source_url: claim.apply_url };
    else out[field] = { status: "estimated", ...(quote ? { quote } : {}) };
  }
  return out;
}

const CLOSED =
  /(no longer (accepting applications|available|open|active)|position (has been|is) (filled|closed)|job (is|has been) (closed|expired|filled)|this (job|posting|position|role) (has expired|is closed)|applications? (are|is|have) closed|page (not found|doesn'?t exist))/i;
export const looksClosed = (pageText: string) => CLOSED.test(pageText.replace(/\u2019/g, "'"));
