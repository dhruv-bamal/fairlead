import type { ResumeContent } from "@fairlead/core";

/** One description of the page, so the PDF and the Word file always say the same thing in the same order. */
export type Entry = { title: string; aside: string; note?: string; url?: string; bullets: string[] };
export type Block = { heading: string; paragraph?: string; pairs?: [string, string][]; entries?: Entry[]; bullets?: string[] };
export type Layout = { name: string; headline: string; contact: { text: string; url?: string }[][]; blocks: Block[] };

const MAP: Record<string, string> = { "₹": "INR ", "→": "to", "≥": ">=", "≤": "<=", "\u2011": "-", "\u00a0": " ", "\u200b": "", "✓": "" };
/** The PDF's built-in font covers Western European text only. Anything else is replaced instead of printed as a wrong letter. */
export const printable = (s: string) =>
  s.replace(/[₹→≥≤\u2011\u00a0\u200b✓]/g, (c) => MAP[c]!).replace(/[^\u0020-\u007e\u00a1-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026]/g, (c) => c.normalize("NFKD").replace(/[^\u0020-\u007e]/g, "")).replace(/ {2,}/g, " ").trim();

const short = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

export function resumeLayout(c: ResumeContent): Layout {
  const list = (items: { text: string }[]) => items.map((b) => b.text).filter(Boolean);
  const blocks: Block[] = [
    { heading: "Summary", paragraph: c.summary },
    { heading: "Skills", pairs: c.skills.filter((s) => s.items.length).map((s) => [s.group, s.items.join(", ")]) },
    { heading: "Projects", entries: c.projects.map((p) => ({ title: p.name, aside: p.period, note: p.stack, ...(p.url && { url: p.url }), bullets: list(p.bullets) })) },
    { heading: "Achievements", bullets: list(c.achievements) },
    { heading: "Certifications", bullets: c.certifications },
    { heading: "Experience", entries: c.experience.map((e) => ({ title: [e.role, e.org].filter(Boolean).join(", "), aside: e.period, bullets: list(e.bullets) })) },
    { heading: "Education", entries: c.education.map((e) => ({ title: e.school, aside: e.period, note: [e.degree, e.result].filter(Boolean).join(", "), bullets: [] })) },
  ];
  return {
    name: c.name,
    headline: c.headline,
    contact: [
      [...(c.email ? [{ text: c.email, url: `mailto:${c.email}` }] : []), ...[c.phone, c.location].filter(Boolean).map((text) => ({ text }))],
      c.links.map((l) => ({ text: short(l.url), url: l.url })),
    ].filter((row) => row.length),
    blocks: blocks.filter((b) => b.paragraph || b.pairs?.length || b.entries?.length || b.bullets?.length),
  };
}
export { short };
