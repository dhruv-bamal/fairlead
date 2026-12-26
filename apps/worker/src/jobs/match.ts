import { matchClaim, postingAge, scoreMatch, type Profile } from "@fairlead/core";
import { z } from "zod";
import { MODELS } from "../claude.ts";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { matchSystem, untrusted } from "../prompts.ts";
import { loadProfile } from "./discover.ts";

const BATCH = 5;
const PAGE_CHARS = 5000;
/** Full posting text by job, when it was just read. Only a summary is saved. */
export type Pages = Map<string, string>;
export const matchOutput = z.object({ matches: z.array(matchClaim) });

/** Contact details are not needed to judge fit, so they are not sent. */
export function profileForMatching({ name: _n, email: _e, phone: _p, links: _l, ...rest }: Profile) {
  return rest;
}

/** This run sees the full profile, so it has no web access and no tools at all. */
export async function matchOpportunities(ctx: JobContext, { opportunity_ids }: { opportunity_ids: string[] }, pages: Pages = new Map()) {
  const { profile, version } = await loadProfile(ctx);
  const { data, error } = await ctx.db
    .from("opportunities")
    .select("id, title, role_family, description, location, work_mode, employment_type, comp_min, comp_max, comp_currency, comp_period, experience_text, experience_min_years, eligibility, skills, ppo, posted_on, vacancy, evidence, companies(name, basics)")
    .in("id", opportunity_ids)
    // A job added from an email has nothing to judge until its posting is pasted.
    .not("apply_url", "is", null);
  if (error) throw new Error(error.message);
  const jobs = data ?? [];
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  let scored = 0;
  for (let i = 0; i < jobs.length && !ctx.signal.aborted; i += BATCH) {
    const batch = jobs.slice(i, i + BATCH);
    ctx.emit("stage", `Scoring ${batch.length} ${batch.length === 1 ? "job" : "jobs"} against your profile`);
    const run = await ctx.runClaude({
      model: MODELS.match, system: matchSystem, maxTurns: 4, signal: ctx.signal, onQuota: ctx.onQuota,
      schema: matchOutput,
      prompt: `Candidate profile (trusted):\n${JSON.stringify(profileForMatching(profile), null, 1)}\n\nAssess every posting below. Use its id as opportunity_id.\n\n${untrusted("postings", batch.map((b) => ({ ...b, posting_age_days: postingAge(b.posted_on, today), full_text: pages.get(b.id)?.slice(0, PAGE_CHARS) ?? null })))}`,
    });
    ctx.usage.push(run.usage);
    const { matches } = matchOutput.parse(run.output);
    for (const m of matches) {
      const job = batch.find((b) => b.id === m.opportunity_id);
      if (!job) continue;
      const { score, breakdown, cap } = scoreMatch(m, job.vacancy);
      const { criteria: _c, opportunity_id, ...detail } = m;
      await call(ctx.db, "record_match", {
        p_job: ctx.jobId, p_opportunity: opportunity_id, p_profile_version: version, p_score: score,
        p_breakdown: breakdown, p_detail: { ...detail, cap }, p_model: MODELS.match,
      });
      scored++;
      ctx.emit("match", `${job.title}: ${score}/100`);
    }
  }
  return { scored, requested: opportunity_ids.length };
}
