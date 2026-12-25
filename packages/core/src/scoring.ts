import { z } from "zod";

export const WEIGHTS = { skills: 35, role_fit: 20, eligibility: 20, evidence: 15, preferences: 10 } as const;
export type Criterion = keyof typeof WEIGHTS;

const points = z.object({ points: z.number().min(0).max(10), why: z.string().max(300) });
const list = (n: number) => z.array(z.string().max(240)).max(n);

export const matchClaim = z.object({
  opportunity_id: z.uuid(),
  criteria: z.object({ skills: points, role_fit: points, eligibility: points, evidence: points, preferences: points }),
  eligible: z.enum(["yes", "likely", "unclear", "no"]),
  eligibility_note: z.string().max(400),
  matched_skills: list(20),
  missing_skills: list(20),
  strengths: list(5),
  weaknesses: list(5),
  outlook: z.enum(["strong", "reasonable", "long_shot"]),
  outlook_reason: z.string().max(500),
  preparation: list(6),
  best_first_move: z.enum(["direct_application", "referral", "recruiter_outreach", "hiring_manager_outreach", "founder_outreach"]),
});
export type MatchClaim = z.infer<typeof matchClaim>;

/** Claude grades each criterion; the total is always computed here, so it can be explained and repeated. */
export function scoreMatch(m: MatchClaim, vacancy: "open" | "closed" | "unverified") {
  const breakdown = Object.fromEntries(
    (Object.keys(WEIGHTS) as Criterion[]).map((k) => [
      k,
      { score: Math.round((m.criteria[k].points / 10) * WEIGHTS[k]), max: WEIGHTS[k], why: m.criteria[k].why },
    ]),
  ) as Record<Criterion, { score: number; max: number; why: string }>;
  let score = Object.values(breakdown).reduce((sum, b) => sum + b.score, 0);
  let cap: string | null = null;
  if (vacancy === "closed") [score, cap] = [Math.min(score, 10), "The posting is closed"];
  else if (m.eligible === "no") [score, cap] = [Math.min(score, 35), "You do not meet a stated requirement"];
  return { score, breakdown, cap };
}
