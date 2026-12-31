import { z } from "zod";
import type { Profile, RoleFamily } from "./domain.ts";

const text = (n: number) => z.string().trim().max(n);
/** `source` is the profile's own wording. When the two differ, the page shows both. */
const line = z.object({ text: text(600), source: text(600).default("") });

/** Everything needed to draw one resume. Saved whole, so an old version never changes. */
export const resumeContent = z.object({
  name: text(200).min(1),
  headline: text(200).default(""),
  email: text(200).default(""),
  phone: text(60).default(""),
  location: text(200).default(""),
  links: z.array(z.object({ label: text(60), url: z.url({ protocol: /^https$/ }) })).max(20).default([]),
  summary: text(1200).default(""),
  skills: z.array(z.object({ group: text(80), items: z.array(text(120)).max(40) })).max(20).default([]),
  projects: z.array(z.object({ name: text(200), stack: text(300), period: text(80), url: text(500), bullets: z.array(line).max(10) })).max(20).default([]),
  experience: z.array(z.object({ org: text(200), role: text(200), period: text(80), bullets: z.array(line).max(10) })).max(20).default([]),
  education: z.array(z.object({ school: text(300), degree: text(300), period: text(80), result: text(100) })).max(10).default([]),
  achievements: z.array(line).max(30).default([]),
  certifications: z.array(text(400)).max(30).default([]),
});
export type ResumeContent = z.infer<typeof resumeContent>;

const pick = z.object({ id: z.string().max(12), text: z.string().max(400) });
/** What Claude may decide. Names, contacts, dates, employers and education are not in here, so it cannot touch them. */
export const tailorClaim = z.object({
  headline: z.string().max(120),
  skills: z.array(z.object({ id: z.string().max(12), items: z.array(z.string().max(120)).max(40) })).max(20),
  projects: z.array(z.object({ id: z.string().max(12), bullets: z.array(pick).max(10) })).max(6),
  experience: z.array(z.object({ id: z.string().max(12), bullets: z.array(pick).max(10) })).max(6),
  achievements: z.array(pick).max(8),
  certifications: z.array(z.string().max(12)).max(10),
  wanted_terms: z.array(z.string().max(80)).max(30).describe("Skills and tools the posting asks for"),
  notes: z.array(z.string().max(240)).max(5).describe("Why these parts were chosen, for the candidate"),
});
export type TailorClaim = z.infer<typeof tailorClaim>;

export type Change = { original: string; suggested: string; reason: string };
export type ResumeDetail = { matched_terms: string[]; missing_terms: string[]; notes: string[]; returned: Change[]; rewritten: number };

const isExposure = (group: string) => /exposure|no project|learning/i.test(group);
const groupLabel = (group: string) => (isExposure(group) ? "Coursework and exposure" : group);
const projectName = (p: Profile["projects"][number], bullets: string[]) =>
  p.ai_assisted && !bullets.some((b) => /\bAI\b/.test(b)) ? `${p.name} (AI-assisted)` : p.name;

/** The profile as Claude sees it for tailoring: ids to choose from, and nothing that identifies the person. */
export function profileForTailoring(p: Profile) {
  const bullets = (prefix: string, items: string[]) => items.map((t, i) => ({ id: `${prefix}.${i}`, text: t }));
  return {
    headline: p.headline,
    summary: p.summary,
    graduating: p.preferences.graduation_year,
    degree: p.education[0]?.degree ?? "",
    target_roles: p.preferences.roles,
    skills: p.skills.map((s, i) => ({ id: `s${i}`, group: s.group, exposure_only: isExposure(s.group), items: s.items })),
    projects: p.projects.map((x, i) => ({ id: `p${i}`, name: x.name, stack: x.stack, has_link: !!x.url, ai_assisted: x.ai_assisted, bullets: bullets(`p${i}`, x.bullets) })),
    experience: p.experience.map((x, i) => ({ id: `e${i}`, role: x.role, bullets: bullets(`e${i}`, x.bullets) })),
    achievements: p.achievements.map((t, i) => ({ id: `a${i}`, text: t })),
    certifications: p.certifications.map((t, i) => ({ id: `c${i}`, text: t })),
  };
}

/** The whole profile as a resume, word for word. Needs no Claude. */
export function resumeFromProfile(p: Profile): ResumeContent {
  const same = (t: string) => ({ text: t, source: t });
  return resumeContent.parse({
    ...header(p),
    headline: p.headline,
    summary: p.summary,
    skills: p.skills.map((s) => ({ group: groupLabel(s.group), items: s.items })),
    projects: p.projects.map((x) => ({ name: projectName(x, x.bullets), stack: x.stack, period: x.period, url: x.url, bullets: x.bullets.map(same) })),
    experience: p.experience.map((x) => ({ org: x.org, role: x.role, period: x.period, bullets: x.bullets.map(same) })),
    achievements: p.achievements.map(same),
    certifications: p.certifications,
  });
}
const header = (p: Profile) => ({ name: p.name, email: p.email, phone: p.phone, location: p.location, links: p.links, education: p.education });

// ------------------------------------------------------------ checking a rewrite
const WORDS: Record<string, string> = { two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12" };
const clean = (s: string) => s.normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/[\u2010-\u2015]/g, "-");
export const numbersIn = (s: string) => {
  const t = clean(s).toLowerCase().replace(/(\d),(?=\d{2,3}\b)/g, "$1");
  return [...(t.match(/\d+(?:\.\d+)?/g) ?? []), ...(t.match(/[a-z]+/g) ?? []).flatMap((w) => WORDS[w] ?? [])];
};
const tokens = (s: string) => (clean(s).match(/[\p{L}\d][\p{L}\d.+#]*/gu) ?? []).map((w) => w.replace(/\.+$/, ""));
/** Crude on purpose: "optimized", "optimizing" and "optimizes" should count as one word. */
const stem = (w: string) => w.toLowerCase().replace(/(?:ization|izing|ized|izes|ize|ing|ed|es|s|e|ly)$/, "");
const has = (haystack: string, term: string) => {
  const words = new Set(tokens(haystack).map(stem));
  const parts = tokens(term).map(stem).filter(Boolean);
  return parts.length > 0 && parts.every((p) => words.has(p));
};

/** Words that make work sound bigger than it was. Allowed only when the profile already says so. */
const INFLATED = (
  "production mission-critical scalable scaled enterprise led lead managed mentored spearheaded pioneered architected owned optimized reduced improved increased boosted " +
  "accelerated streamlined maximized expert advanced proficient extensive seasoned experienced senior professional customers clients users million " +
  "thousands robust fault-tolerant distributed microservices deployed launched automated high-performance real-time industry-grade cutting-edge " +
  "comprehensive proven secured hardened tested monitored"
).split(" ");

/**
 * Says why a rewrite goes beyond its source, or returns null when nothing new was found.
 * This catches new numbers, new names and tools, words taken from the posting, and inflated claims.
 * It cannot judge meaning, so the page still shows every rewrite beside the original.
 */
export function unsupported(rewrite: string, source: string, postingTerms: string[] = [], knownSkills: string[] = [], check = { inflated: true }): string | null {
  const known = new Set(numbersIn(source));
  const number = numbersIn(rewrite).find((n) => !known.has(n));
  if (number) return `The number ${number} is not in your profile here`;
  const term = [...postingTerms, ...knownSkills].find((t) => has(rewrite, t) && !has(source, t));
  if (term) return `“${term}” is not in your profile here`;
  const sourceWords = new Set(tokens(source).map(stem));
  const inflated = check.inflated && INFLATED.find((w) => has(rewrite, w) && !has(source, w));
  if (inflated) return `“${inflated}” is not in your profile here`;
  // A capital, digit or symbol inside a sentence usually marks a name or a tool.
  for (const sentence of clean(rewrite).split(/(?<=[.!?:;])\s+/)) {
    const name = tokens(sentence).find((w, i) => (/^.+[\p{Lu}\d.+#]/u.test(w) || (i > 0 && /^\p{Lu}/u.test(w))) && !/^\d/.test(w) && !sourceWords.has(stem(w)));
    if (name) return `“${name}” is not in your profile here`;
  }
  return null;
}

const HEDGE = /course|exposure|learning|studying|basic|concept|fundamental|familiar|interest/i;
/** Topics the profile knows only from a course, a basic level or exposure. */
export const shallowTerms = (p: Profile) =>
  p.skills.flatMap((s) => (isExposure(s.group) ? s.items : s.items.filter((i) => /\((basic|fundamentals|course)\)/i.test(i)))).map((i) => i.replace(/\(.*?\)|\bconcepts?\b|\bfundamentals\b/gi, "").trim());
/** Says so when a sentence presents one of those topics as a real skill. */
export const onlyExposure = (sentence: string, shallow: string[]): string | null => {
  const term = HEDGE.test(sentence) ? undefined : shallow.find((t) => has(sentence, t));
  return term ? `“${term}” is only coursework or exposure in your profile` : null;
};

/**
 * Builds the resume from Claude's choices. Anything not backed by the profile goes back to the original words.
 * jobTitle is the role applied for. The headline may name it as what you are seeking, never as what you are.
 */
export function composeResume(p: Profile, claim: TailorClaim, jobTitle = ""): { content: ResumeContent; detail: ResumeDetail } {
  const returned: Change[] = [];
  let rewritten = 0;
  const skills = p.skills.flatMap((s) => s.items);
  const terms = claim.wanted_terms;
  const at = <T,>(items: T[], id: string, prefix: string): T | undefined => (id.startsWith(prefix) && /^\d+$/.test(id.slice(prefix.length)) ? items[Number(id.slice(prefix.length))] : undefined);
  const once = () => { const seen = new Set<string>(); return (id: string) => !seen.has(id) && !!seen.add(id); };

  const check = (suggested: string, original: string, context: string) => {
    const next = suggested.replace(/\s+/g, " ").trim();
    if (!next || next === original) return { text: original, source: original };
    const hidesAi = /\bAI\b/.test(original) && !/\bAI\b/.test(next);
    const reason = hidesAi ? "It hides that AI tools were used" : unsupported(next, `${original} ${context}`, terms, skills);
    if (reason) {
      returned.push({ original, suggested: next, reason });
      return { text: original, source: original };
    }
    rewritten++;
    return { text: next, source: original };
  };
  const lines = (chosen: { id: string; text: string }[], from: string[], prefix: string, context: string) => {
    const first = once();
    return chosen.flatMap(({ id, text: t }) => {
      const original = at(from, id, prefix);
      return original && first(id) ? [check(t, original, context)] : [];
    });
  };

  // The headline may draw on the whole profile, but a topic known only from a course must say so.
  const whole = [resumeText(resumeFromProfile(p)), ...p.education.flatMap((e) => [e.degree, e.period]), ...p.preferences.roles, p.preferences.graduation_year ?? ""].join("\n");
  const shallow = shallowTerms(p);
  const intro = (suggested: string, original: string) => {
    const next = suggested.replace(/\s+/g, " ").trim();
    if (!next || next === original) return original;
    const vague = next.split(/(?<=[.!?])\s+/).map((s) => onlyExposure(s, shallow)).find(Boolean);
    const [now, sought = ""] = next.split(/(?=\bseeking\b)/i);
    const reason = vague ?? unsupported(now!, whole, terms) ?? unsupported(sought, `${whole}\nseeking ${jobTitle}`, terms);
    if (reason) {
      returned.push({ original, suggested: next, reason });
      return original;
    }
    rewritten++;
    return next;
  };

  const firstSkill = once(), firstProject = once(), firstJob = once(), firstCertificate = once();
  const chosenSkills = claim.skills.flatMap(({ id, items }) => {
    const group = at(p.skills, id, "s");
    if (!group || !firstSkill(id)) return [];
    const kept = [...new Set(items)].flatMap((i) => group.items.find((g) => g.toLowerCase() === i.trim().toLowerCase()) ?? []);
    return kept.length ? [{ group: groupLabel(group.group), items: kept }] : [];
  });
  const projects = claim.projects.flatMap(({ id, bullets }) => {
    const x = at(p.projects, id, "p");
    if (!x || !firstProject(id)) return [];
    const kept = lines(bullets, x.bullets, `${id}.`, `${x.name} ${x.stack}`);
    return kept.length ? [{ name: projectName(x, kept.map((b) => b.text)), stack: x.stack, period: x.period, url: x.url, bullets: kept }] : [];
  });
  const base = resumeFromProfile(p);
  // School marks stay in the full version. Job resumes usually list the degree only.
  const degrees = p.education.filter((e) => !/\bclass\s*(x|xii|10|12)\b|\b(10th|12th)\b|secondary/i.test(e.degree));
  const content = resumeContent.parse({
    ...header(p),
    education: degrees.length ? degrees : p.education,
    headline: intro(claim.headline, p.headline),
    // Recruiters read the projects first, so a tailored resume has no summary. The full version keeps yours.
    summary: "",
    // An empty choice would hide real work, so it falls back to everything.
    skills: chosenSkills.length ? chosenSkills : base.skills,
    projects: projects.length ? projects : base.projects,
    experience: claim.experience.flatMap(({ id, bullets }) => {
      const x = at(p.experience, id, "e");
      return x && firstJob(id) ? [{ org: x.org, role: x.role, period: x.period, bullets: lines(bullets, x.bullets, `${id}.`, `${x.org} ${x.role}`) }] : [];
    }),
    achievements: lines(claim.achievements, p.achievements, "a", ""),
    certifications: claim.certifications.flatMap((id) => { const c = at(p.certifications, id, "c"); return c && firstCertificate(id) ? [c] : []; }),
  });
  const everything = resumeText(content);
  const wanted = [...new Set(terms.map((t) => t.trim()).filter(Boolean))];
  return {
    content,
    detail: { matched_terms: wanted.filter((t) => has(everything, t)), missing_terms: wanted.filter((t) => !has(everything, t)), notes: [...claim.notes, ...(degrees.length && degrees.length < p.education.length ? ["Class X and XII are left out. Add them if the application asks for them."] : [])], returned, rewritten },
  };
}

export const resumeText = (c: ResumeContent) =>
  [c.headline, c.summary, ...c.skills.flatMap((s) => s.items), ...c.projects.flatMap((x) => [x.name, x.stack, ...x.bullets.map((b) => b.text)]),
    ...c.experience.flatMap((x) => [x.role, x.org, ...x.bullets.map((b) => b.text)]), ...c.achievements.map((a) => a.text), ...c.certifications].join("\n");

// ---------------------------------------------------------------- recommendation
export type ResumeInfo = {
  id: string; kind: "profile" | "role" | "job" | "upload"; title: string; version: number; role_family: string | null;
  opportunity_id: string | null; profile_version: number | null; created_at: string; archived_at: string | null;
};
/** Best saved resume for a job: made for it, then for its role, then general. Newest version of each. */
export function recommendResume<T extends ResumeInfo>(resumes: T[], job: { id: string; role_family: string }): { resume: T; reason: string } | null {
  const live = resumes.filter((r) => !r.archived_at).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const steps: [(r: T) => boolean, string][] = [
    [(r) => r.opportunity_id === job.id, "Made for this job"],
    [(r) => r.kind === "role" && r.role_family === job.role_family, "Made for this kind of role"],
    [(r) => r.kind === "upload" && r.role_family === job.role_family, "Your uploaded resume for this kind of role"],
    [(r) => r.kind === "profile", "Your full profile"],
    [(r) => r.kind === "upload" && !r.role_family, "Your uploaded resume"],
  ];
  for (const [fits, reason] of steps) {
    const resume = live.find(fits);
    if (resume) return { resume, reason };
  }
  return null;
}

/** Safe on every system, and clear to the person who receives it. */
export const resumeFileName = (name: string, title: string, ext: string) =>
  `${[name, title, "Resume"].join(" ").normalize("NFKD").replace(/[^A-Za-z0-9 ]+/g, " ").trim().replace(/ +/g, "_").slice(0, 110)}.${ext}`;
export const TAILOR_ROLES: RoleFamily[] = ["applied_ai", "ai_engineer", "forward_deployed", "backend"];
