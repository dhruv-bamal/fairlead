import {
  buildPreparation, gradeReports, prepareClaim, privateTokens, reportsClaim, ROLE_FAMILIES, ROUND_KINDS, TOPICS,
  type Preparation, type RoleFamily, type RoundKind, type Seen,
} from "@fairlead/core";
import { MODELS, QuotaError } from "../claude.ts";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { errorText } from "../log.ts";
import { interviewResearchSystem, prepareSystem, untrusted } from "../prompts.ts";
import { loadProfile } from "./discover.ts";
import { freshDossier, readSources, researchCompany } from "./dossier.ts";
import { profileForMatching } from "./match.ts";
import { readPosting } from "./posting.ts";
import { istDate } from "./strategy.ts";

const LIMITS = { searches: 6, fetches: 6 };
type Round = {
  opportunity_id: string; kind: RoundKind; name: string; on_date: string | null; at_time: string | null; notes: string;
  earlier: { kind: string; name: string; result: string; asked: string; to_improve: string }[]; weak_topics: string[];
};
type Posting = Awaited<ReturnType<typeof readPosting>>;

/** This run has web access, so it is told the company, the role and the kind of round, and nothing you wrote. */
async function researchInterviews(ctx: JobContext, job: Posting, kind: RoundKind) {
  const { profile } = await loadProfile(ctx);
  const { company, row } = job;
  ctx.emit("stage", `Claude is looking for interview reports about ${company.name}`);
  const hits: Seen["hits"] = [];
  const run = await ctx.runClaude({
    model: MODELS.prepare, system: interviewResearchSystem, maxTurns: 24, web: LIMITS, schema: reportsClaim, secrets: privateTokens(profile),
    signal: ctx.signal, onQuota: ctx.onQuota, onHits: (found) => hits.push(...found), onActivity: ctx.emit,
    onDenied: (tool, reason) => ctx.emit("rejected", `Blocked ${tool}: ${reason}`),
    prompt: `Find out how this company interviews. You have at most ${LIMITS.searches} searches and ${LIMITS.fetches} page reads.\n\n${untrusted("round", {
      company: company.name, website: company.website, role: row.title, kind_of_role: ROLE_FAMILIES[row.role_family as RoleFamily], round: ROUND_KINDS[kind],
    })}`,
  });
  ctx.usage.push(run.usage);
  const claim = reportsClaim.parse(run.output);
  const { reports, dropped } = gradeReports(claim, company.name, { hits, pages: await readSources(ctx, claim.reports) });
  for (const d of dropped) ctx.emit("rejected", `Left out: ${d}`);
  ctx.emit("found", reports.length ? `Kept ${reports.length} ${reports.length === 1 ? "report" : "reports"} with a source` : "No interview reports with a source were found");
  return { reports, not_found: claim.not_found };
}

/** Research first, then practice material from a run that sees the profile and has no web access and no tools. */
export async function prepareJob(ctx: JobContext, { interview_id }: { interview_id: string }) {
  const { profile, version } = await loadProfile(ctx);
  const round = await call<Round>(ctx.db, "prepare_context", { p_job: ctx.jobId, p_interview: interview_id }).catch((e) => {
    throw errorText(e).includes("not_planned") ? new Error("This round is finished or cancelled, so there is nothing to prepare.") : e;
  });
  const job = await readPosting(ctx, round.opportunity_id, null);
  const { company, row } = job;

  // Preparation from the posting and profile alone is still useful, so failed research does not stop it.
  const optional = <T>(what: string, work: Promise<T>) => work.catch((e): null => {
    if (e instanceof QuotaError || ctx.signal.aborted) throw e;
    ctx.emit("error", `${what} did not finish: ${errorText(e)}`);
    return null;
  });
  const [dossier, found] = await Promise.all([
    freshDossier(company) ?? optional("Company research", researchCompany(ctx, job)),
    optional("Interview research", researchInterviews(ctx, job, round.kind)),
  ]);
  if (ctx.signal.aborted) throw new Error("Stopped.");

  ctx.emit("stage", "Claude is writing practice material");
  const today = istDate();
  const days = round.on_date ? Math.round((Date.parse(round.on_date) - Date.parse(today)) / 86_400_000) : null;
  const run = await ctx.runClaude({
    model: MODELS.prepare, system: prepareSystem, maxTurns: 4, schema: prepareClaim, signal: ctx.signal, onQuota: ctx.onQuota,
    prompt: [
      `Today is ${today}. The round is: ${ROUND_KINDS[round.kind]}. ${days == null ? "It has no date yet." : days > 0 ? `It is in ${days} ${days === 1 ? "day" : "days"}, on ${round.on_date}.` : "It is today."}`,
      `Candidate profile (trusted):\n${JSON.stringify(profileForMatching(profile), null, 1)}`,
      untrusted("round", { name: round.name, notes: round.notes, topics_the_student_found_hard: round.weak_topics, earlier_rounds_for_this_job: round.earlier }),
      untrusted("posting", { company: company.name, ...job.text }),
      untrusted("company", (dossier?.facts ?? []).map((f) => ({ topic: TOPICS[f.topic], fact: f.text, checked: f.status === "verified" }))),
      untrusted("interview_reports", (found?.reports ?? []).map((r) => ({ about: r.about, report: r.text, checked: r.status === "verified" }))),
    ].join("\n\n"),
  });
  ctx.usage.push(run.usage);
  const { tasks, dropped, ...practice } = buildPreparation(prepareClaim.parse(run.output), profile, { company: company.name, title: row.title, skills: row.skills ?? [], today, on: round.on_date });
  for (const d of dropped) ctx.emit("rejected", `Left out, because your profile does not show it: ${d}`);
  if (!practice.questions.length) throw new Error("No practice question passed the checks. Try again.");

  const detail: Preparation = { reports: found?.reports ?? [], not_found: found?.not_found ?? [], researched: !!found, ...practice, posting: !!job.text.full_text };
  await call(ctx.db, "record_preparation", { p_job: ctx.jobId, p_interview: interview_id, p: { profile_version: version, detail, tasks } });
  ctx.emit("stage", `Preparation saved: ${detail.questions.length} practice questions, ${tasks.length} steps and ${detail.reports.length} ${detail.reports.length === 1 ? "report" : "reports"} from others`);
  return { questions: detail.questions.length, steps: tasks.length, reports: detail.reports.length };
}
