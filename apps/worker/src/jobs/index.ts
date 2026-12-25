import type { JobRequest } from "@fairlead/core";
import { discoveryBrief, findPpo } from "@fairlead/core";
import { MODELS } from "../claude.ts";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { pool } from "../fetch.ts";
import { extractSystem, untrusted } from "../prompts.ts";
import { discover, loadProfile } from "./discover.ts";
import { matchOpportunities, type Pages } from "./match.ts";
import { checkVacancy, createRecorder } from "./record.ts";
import { dossierJob } from "./dossier.ts";
import { tailorResume } from "./resume.ts";
import { strategyJob } from "./strategy.ts";

/** Re-checks whether saved jobs are still open. Uses no Claude quota. */
async function verify(ctx: JobContext, { opportunity_ids }: { opportunity_ids: string[] }) {
  const { data } = await ctx.db.from("opportunities").select("id, title, apply_url, external_id").in("id", opportunity_ids);
  const counts = { open: 0, closed: 0, unverified: 0 };
  const pages: Pages = new Map();
  await pool(data ?? [], 4, async (o) => {
    if (ctx.signal.aborted) return;
    const r = await checkVacancy(ctx, o.apply_url, o.title, o.external_id);
    counts[r.vacancy]++;
    if (r.page) pages.set(o.id, r.page);
    await call(ctx.db, "record_verification", { p_job: ctx.jobId, p_opportunity: o.id, p_vacancy: r.vacancy, p_note: r.note, p_ppo_quote: r.page && findPpo(r.page) });
    ctx.emit("verify", `${o.title}: ${r.vacancy}`, o.apply_url);
  });
  return { counts, pages };
}

/** Saves a posting you pasted, for sites that must not be read automatically. */
async function importPosting(ctx: JobContext, params: { url: string; text: string }) {
  const { profile } = await loadProfile(ctx);
  ctx.emit("stage", "Claude is reading the posting you pasted");
  const { record, added, pages } = createRecorder(ctx, { target: 1, pasted: params, sourceKind: "manual" });
  const run = await ctx.runClaude({
    model: MODELS.extract, system: extractSystem, maxTurns: 5, onRecord: record, signal: ctx.signal, onQuota: ctx.onQuota,
    prompt: `Candidate brief:\n${discoveryBrief(profile)}\n\nThe candidate chose this posting, so save it even if it is a stretch. apply_url and source_url are ${params.url}\n\n${untrusted("posting", params.text)}`,
  });
  ctx.usage.push(run.usage);
  if (added.length) await matchOpportunities(ctx, { opportunity_ids: added }, pages);
  return { found: added.length };
}

export async function runJob(ctx: JobContext, request: JobRequest): Promise<Record<string, unknown>> {
  switch (request.kind) {
    case "discover": return discover(ctx, request.params);
    case "import": return importPosting(ctx, request.params);
    case "match": {
      // A closed job must not get a high score, so check first. This part uses no Claude quota.
      const { pages } = await verify(ctx, request.params);
      return matchOpportunities(ctx, request.params, pages);
    }
    case "verify": return (await verify(ctx, request.params)).counts;
    case "resume": return tailorResume(ctx, request.params);
    case "dossier": return dossierJob(ctx, request.params);
    case "strategy": return strategyJob(ctx, request.params);
  }
}
