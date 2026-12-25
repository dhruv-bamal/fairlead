import {
  buildPlan, OLD_POSTING_DAYS, postingAge, repairClaim, strategyClaim, TOPICS,
  type Dossier, type DraftContext, type Plan, type StrategyClaim,
} from "@fairlead/core";
import { MODELS, QuotaError } from "../claude.ts";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { errorText } from "../log.ts";
import { strategySystem, untrusted } from "../prompts.ts";
import { loadProfile } from "./discover.ts";
import { isNotChosen, knownPeople, researchCompany } from "./dossier.ts";
import { profileForMatching } from "./match.ts";
import { readPosting } from "./posting.ts";

const FRESH_DAYS = 30;
export const istDate = (at = new Date()) => at.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const flagged = (plan: Plan) => plan.messages.flatMap((m, index) => {
  const problems = [...m.flags, ...(m.follow_up?.flags ?? [])];
  return problems.length ? [{ index, problems }] : [];
});

/** This run sees the profile without name or contact details, and has no web access and no tools. */
export async function strategyJob(ctx: JobContext, { opportunity_id }: { opportunity_id: string }) {
  const { profile, version } = await loadProfile(ctx);
  const job = await readPosting(ctx, opportunity_id, "This job has closed, so no plan was made.");
  const { row, company } = job;

  let dossier = company.dossier as Dossier | null;
  if (!dossier || !company.dossier_at || Date.now() - Date.parse(company.dossier_at) > FRESH_DAYS * 86_400_000) {
    dossier = await researchCompany(ctx, job).catch((e) => {
      if (e instanceof QuotaError || ctx.signal.aborted || isNotChosen(e)) throw e;
      ctx.emit("error", `Company research did not finish: ${errorText(e)}. The plan is based on the posting only.`);
      return null;
    });
  }
  if (ctx.signal.aborted) throw new Error("Stopped.");

  const contacts = await knownPeople(ctx, row.id);
  const { data: match } = await ctx.db.from("matches").select("score, detail").eq("opportunity_id", row.id).order("profile_version", { ascending: false }).limit(1).maybeSingle();
  const today = istDate();
  const age = postingAge(row.posted_on, today);
  const { preparation: _p, ...assessment } = (match?.detail ?? {}) as Record<string, unknown>;

  ctx.emit("stage", "Claude is writing your plan and drafts");
  const context = [
    `Today is ${today}. This exact posting was just checked at ${row.apply_url}. ${job.check}. The deadline is ${row.deadline_on ?? "not stated"}. ${age == null ? "The posting date is not stated." : `The posting is ${age} days old${age > OLD_POSTING_DAYS ? ", so it may already be filled or always open" : ""}.`}`,
    `Candidate profile (trusted):\n${JSON.stringify(profileForMatching(profile), null, 1)}`,
    `Earlier assessment of the fit:\n${JSON.stringify({ score: match?.score ?? null, ...assessment }, null, 1)}`,
    untrusted("posting", { company: company.name, ...job.text }),
    untrusted("research", (dossier?.facts ?? []).map((f) => ({ topic: TOPICS[f.topic], fact: f.text, checked: f.status === "verified" }))),
    untrusted("people", contacts),
  ].join("\n\n");
  const ask = { model: MODELS.strategy, system: strategySystem, maxTurns: 4, signal: ctx.signal, onQuota: ctx.onQuota };
  const run = await ctx.runClaude({ ...ask, schema: strategyClaim, prompt: context });
  ctx.usage.push(run.usage);

  let claim: StrategyClaim = strategyClaim.parse(run.output);
  const known: DraftContext = {
    profile, contacts, company: company.name, title: row.title, applyUrl: row.apply_url, skills: row.skills ?? [],
    facts: [JSON.stringify(job.text), ...(dossier?.facts ?? []).map((f) => `${f.text} ${f.quote ?? ""}`), ...contacts.map((c) => `${c.name} ${c.title}`)].join("\n"),
  };
  let plan = buildPlan(claim, known, today, row.deadline_on);
  const problems = flagged(plan);
  if (problems.length && !ctx.signal.aborted) {
    ctx.emit("stage", `Rewriting ${problems.length === 1 ? "a draft" : `${problems.length} drafts`} that said more than your profile does`);
    // One more try. Whatever is still unsupported afterwards is marked for you.
    const again = await ctx.runClaude({
      ...ask, schema: repairClaim,
      prompt: `${context}\n\nYou wrote these drafts, and a program marked lines it could not support. Return each draft in full with the marked lines rewritten or removed. Change nothing else.\n\n${JSON.stringify(problems.map(({ index, problems: marked }) => ({ index, subject: claim.messages[index]!.subject, body: claim.messages[index]!.body, follow_up: claim.messages[index]!.follow_up, marked })), null, 1)}`,
    }).catch((e) => { if (e instanceof QuotaError) return null; throw e; });
    if (again) {
      ctx.usage.push(again.usage);
      const { messages } = repairClaim.parse(again.output);
      const next = { ...claim, messages: claim.messages.map((m, i) => { const fix = messages.find((x) => x.index === i); return fix && problems.some((p) => p.index === i) ? { ...m, subject: fix.subject, body: fix.body, follow_up: fix.follow_up } : m; }) };
      const better = buildPlan(next, known, today, row.deadline_on);
      if (flagged(better).flatMap((p) => p.problems).length <= problems.flatMap((p) => p.problems).length) [claim, plan] = [next, better];
    }
  }

  const left = flagged(plan).flatMap((p) => p.problems);
  for (const f of left) ctx.emit("rejected", `Marked for you to check. ${f.reason}: ${f.line}`);
  await call(ctx.db, "record_strategy", {
    p_job: ctx.jobId, p_opportunity: row.id,
    p: { profile_version: version, detail: { ...plan.detail, researched: !!dossier }, tasks: plan.tasks, messages: plan.messages },
  });
  ctx.emit("stage", `Plan saved: ${plan.tasks.length} steps and ${plan.messages.length} ${plan.messages.length === 1 ? "draft" : "drafts"}${left.length ? `, ${left.length} lines to check` : ""}`);
  return { steps: plan.tasks.length, drafts: plan.messages.length, marked: left.length };
}
