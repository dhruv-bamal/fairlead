import { z } from "zod";

export const STAGES = [
  ["discovered", "Discovered"],
  ["shortlisted", "Shortlisted"],
  ["preparing", "Preparing"],
  ["applied", "Applied"],
  ["outreach", "Outreach"],
  ["follow_up", "Follow-up"],
  ["response_received", "Response received"],
  ["assessment", "Assessment"],
  ["technical_interview", "Technical interview"],
  ["hr_interview", "Behavioral / HR"],
  ["additional_rounds", "Additional rounds"],
  ["negotiation", "Negotiation"],
  ["offer_received", "Offer received"],
  ["offer_accepted", "Offer accepted"],
  ["offer_declined", "Offer declined"],
  ["rejected", "Rejected"],
  ["withdrawn", "Withdrawn"],
] as const;
export type Stage = (typeof STAGES)[number][0];
export const STAGE_IDS = STAGES.map(([id]) => id) as [Stage, ...Stage[]];
export const stageLabel = (id: string) => STAGES.find(([s]) => s === id)?.[1] ?? id;

export const ROLE_FAMILIES = {
  applied_ai: "Applied AI",
  ai_engineer: "AI Engineer",
  forward_deployed: "Forward Deployed",
  backend: "Backend",
  other: "Other",
} as const;
export type RoleFamily = keyof typeof ROLE_FAMILIES;

/** Fields whose truth we track separately from their value. */
export const EVIDENCE_FIELDS = [
  "compensation",
  "posted_on",
  "deadline_on",
  "experience",
  "eligibility",
  "ppo",
  "location",
] as const;
export type EvidenceField = (typeof EVIDENCE_FIELDS)[number];
export type Evidence = Partial<
  Record<EvidenceField, { status: "verified" | "estimated" | "unavailable"; quote?: string; source_url?: string }>
>;

const text = (max: number) => z.string().trim().min(1).max(max);
const isoDate = z.iso.date();

/** What Claude may submit. Everything here is a claim until the worker checks it. */
export const opportunityClaim = z.object({
  company: text(120),
  company_website: z.url({ protocol: /^https?$/ }).max(300).nullish(),
  company_summary: text(600).nullish().describe("What the company does, in one or two sentences"),
  company_stage: text(80).nullish().describe("For example seed, series B, public; omit if unknown"),
  title: text(160),
  role_family: z.enum(Object.keys(ROLE_FAMILIES) as [RoleFamily, ...RoleFamily[]]),
  apply_url: z.url({ protocol: /^https$/ }).max(1000),
  source_url: z.url({ protocol: /^https$/ }).max(1000).describe("The page where you read this posting"),
  description: text(4000).describe("Your own short summary of the role, not a copy of the posting"),
  location: text(160).nullish(),
  work_mode: z.enum(["onsite", "hybrid", "remote", "unknown"]).default("unknown"),
  employment_type: z.enum(["internship", "full_time", "contract", "unknown"]).default("unknown"),
  comp_min: z.number().nonnegative().nullish(),
  comp_max: z.number().nonnegative().nullish(),
  comp_currency: z.string().regex(/^[A-Z]{3}$/).nullish(),
  comp_period: z.enum(["month", "year"]).nullish(),
  posted_on: isoDate.nullish(),
  deadline_on: isoDate.nullish(),
  experience_min_years: z.number().min(0).max(40).nullish(),
  experience_text: text(300).nullish(),
  eligibility: text(500).nullish(),
  skills: z.array(text(60)).max(30).default([]),
  ppo: z.enum(["yes", "no", "unknown"]).default("unknown"),
  quotes: z
    .partialRecord(z.enum(EVIDENCE_FIELDS), z.string().trim().min(3).max(200))
    .default({})
    .describe("Exact words from the posting that support each field. Omit a field you inferred."),
});
export type OpportunityClaim = z.infer<typeof opportunityClaim>;

/** Typed requests only. There is deliberately no free-text prompt field. */
export const jobRequest = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("discover"), params: z.object({ target: z.number().int().min(1).max(10) }) }),
  z.object({
    kind: z.literal("import"),
    params: z.object({ url: z.url({ protocol: /^https$/ }).max(1000), text: z.string().trim().min(80).max(15000), opportunity_id: z.uuid().optional() }),
  }),
  z.object({ kind: z.literal("match"), params: z.object({ opportunity_ids: z.array(z.uuid()).min(1).max(15) }) }),
  z.object({ kind: z.literal("verify"), params: z.object({ opportunity_ids: z.array(z.uuid()).min(1).max(50) }) }),
  z.object({
    kind: z.literal("resume"),
    params: z.union([z.strictObject({ opportunity_id: z.uuid() }), z.strictObject({ role_family: z.enum(["applied_ai", "ai_engineer", "forward_deployed", "backend"]) })]),
  }),
  z.object({ kind: z.literal("dossier"), params: z.strictObject({ opportunity_id: z.uuid() }) }),
  z.object({ kind: z.literal("strategy"), params: z.strictObject({ opportunity_id: z.uuid() }) }),
  z.object({ kind: z.literal("prepare"), params: z.strictObject({ interview_id: z.uuid() }) }),
  z.object({ kind: z.literal("mail"), params: z.strictObject({}) }),
  z.object({ kind: z.literal("reply"), params: z.strictObject({ email_id: z.uuid() }) }),
  z.object({ kind: z.literal("gmail_draft"), params: z.strictObject({ message_id: z.uuid() }) }),
  z.object({ kind: z.literal("daily"), params: z.strictObject({}) }),
]);
export type JobRequest = z.infer<typeof jobRequest>;

const line = z.string().trim().max(400);
export const profileSchema = z.object({
  name: line,
  headline: line.default(""),
  email: z.union([z.literal(""), z.email()]).default(""),
  phone: line.default(""),
  location: line.default(""),
  summary: z.string().max(2000).default(""),
  links: z.array(z.object({ label: line, url: z.url({ protocol: /^https$/ }) })).max(20).default([]),
  education: z
    .array(z.object({ school: line, degree: line, period: line.default(""), result: line.default("") }))
    .max(10)
    .default([]),
  skills: z.array(z.object({ group: line, items: z.array(line).max(40) })).max(20).default([]),
  projects: z
    .array(
      z.object({
        name: line,
        stack: line.default(""),
        period: line.default(""),
        url: z.union([z.literal(""), z.url()]).default(""),
        ai_assisted: z.boolean().default(false),
        bullets: z.array(z.string().max(600)).max(10),
      }),
    )
    .max(20)
    .default([]),
  experience: z
    .array(z.object({ org: line, role: line, period: line.default(""), bullets: z.array(z.string().max(600)).max(10) }))
    .max(20)
    .default([]),
  achievements: z.array(z.string().max(600)).max(30).default([]),
  certifications: z.array(line).max(30).default([]),
  preferences: z
    .object({
      roles: z.array(line).max(10).default([]),
      locations: z.array(line).max(20).default([]),
      open_to_remote: z.boolean().default(true),
      open_to_international: z.boolean().default(true),
      internship_min_inr_month: z.number().nullable().default(null),
      internship_max_inr_month: z.number().nullable().default(null),
      full_time_min_lpa: z.number().nullable().default(null),
      full_time_max_lpa: z.number().nullable().default(null),
      graduation_year: z.number().int().nullable().default(null),
      availability: line.default(""),
      priorities: z.string().max(1000).default(""),
    })
    .prefault({}),
});
export type Profile = z.infer<typeof profileSchema>;

/**
 * The only profile data the web-connected Claude run ever sees. No name, contact
 * details, links, employer names or school, so a hostile page has nothing to steal.
 */
export function discoveryBrief(profile: Profile): string {
  const p = profile.preferences;
  return JSON.stringify(
    {
      graduating: p.graduation_year,
      level: "student, no full-time experience",
      target_roles: p.roles,
      skills: profile.skills.flatMap((g) => g.items),
      preferred_locations: p.locations,
      remote: p.open_to_remote,
      international: p.open_to_international,
      internship_inr_per_month: [p.internship_min_inr_month, p.internship_max_inr_month],
      full_time_lpa: [p.full_time_min_lpa, p.full_time_max_lpa],
    },
    null,
    1,
  );
}

/** Values that must never leave the Mac inside a search query or fetched URL. */
export function privateTokens(profile: Profile): string[] {
  const digits = profile.phone.replace(/\D/g, "").slice(-10);
  const handles = profile.links.map((l) => new URL(l.url).pathname.split("/").filter(Boolean).pop() ?? "");
  return [profile.name, profile.email, profile.email.split("@")[0] ?? "", digits, ...handles]
    .map((t) => t.toLowerCase().trim())
    .filter((t) => t.length >= 5);
}
