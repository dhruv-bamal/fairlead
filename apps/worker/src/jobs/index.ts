import type { JobRequest } from "@fairlead/core";
import { discoveryBrief } from "@fairlead/core";
import { MODELS } from "../claude.ts";
import type { JobContext } from "../context.ts";
import { extractSystem, untrusted } from "../prompts.ts";
import { discover, loadProfile } from "./discover.ts";
import { dailyJob } from "./daily.ts";
import { dossierJob } from "./dossier.ts";
import { gmailDraftJob, replyJob, syncMail } from "./mail.ts";
import { matchOpportunities } from "./match.ts";
import { prepareJob } from "./prepare.ts";
import { createRecorder } from "./record.ts";
import { tailorResume } from "./resume.ts";
import { strategyJob } from "./strategy.ts";
import { verify } from "./verify.ts";

/** Saves a posting you pasted, for sites that must not be read automatically. */
async function importPosting(ctx: JobContext, params: { url: string; text: string; opportunity_id?: string }) {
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
    case "prepare": return prepareJob(ctx, request.params);
    case "mail": return syncMail(ctx);
    case "reply": return replyJob(ctx, request.params);
    case "gmail_draft": return gmailDraftJob(ctx, request.params);
    case "daily": return dailyJob(ctx);
  }
}
