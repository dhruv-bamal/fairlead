import { composeResume, profileForTailoring, ROLE_FAMILIES, tailorClaim, type JobRequest } from "@fairlead/core";
import { MODELS } from "../claude.ts";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { tailorSystem, untrusted } from "../prompts.ts";
import { loadProfile } from "./discover.ts";
import { checkVacancy } from "./record.ts";

type Target = Extract<JobRequest, { kind: "resume" }>["params"];

/** Reads the full posting again, because only a short summary of it is saved. */
async function posting(ctx: JobContext, id: string) {
  const { data: o, error } = await ctx.db
    .from("opportunities")
    .select("id, title, role_family, description, skills, experience_text, eligibility, apply_url, external_id, companies(name)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!o) throw new Error("That job is no longer saved.");
  ctx.emit("stage", "Reading the full posting", o.apply_url);
  const checked = await checkVacancy(ctx, o.apply_url, o.title, o.external_id);
  await call(ctx.db, "record_verification", { p_job: ctx.jobId, p_opportunity: o.id, p_vacancy: checked.vacancy, p_note: checked.note });
  if (checked.vacancy === "closed") throw new Error("This job has closed, so no resume was made.");
  const { title, description, skills, experience_text, eligibility } = o;
  return {
    row: o,
    company: (o.companies as unknown as { name: string }).name,
    text: { title, summary: description, skills, experience: experience_text, eligibility, full_text: checked.page?.slice(0, 9000) ?? null },
  };
}

/** This run sees the profile without contact details, and has no web access and no tools. */
export async function tailorResume(ctx: JobContext, target: Target) {
  const { profile, version } = await loadProfile(ctx);
  const job = "opportunity_id" in target ? await posting(ctx, target.opportunity_id) : null;
  const role = "role_family" in target ? ROLE_FAMILIES[target.role_family] : null;
  if (ctx.signal.aborted) throw new Error("Stopped.");

  ctx.emit("stage", "Claude is choosing the most relevant parts of your profile");
  const run = await ctx.runClaude({
    model: MODELS.tailor, system: tailorSystem, maxTurns: 4, schema: tailorClaim, signal: ctx.signal, onQuota: ctx.onQuota,
    prompt: `Candidate profile (trusted). Refer to parts by id:\n${JSON.stringify(profileForTailoring(profile), null, 1)}\n\n${
      job ? `Prepare the resume for this posting.\n\n${untrusted("posting", job.text)}`
        : `Prepare a general resume for ${role} internships and entry-level roles in India. There is no specific posting, so wanted_terms are what such roles commonly ask for.`}`,
  });
  ctx.usage.push(run.usage);
  const { content, detail } = composeResume(profile, tailorClaim.parse(run.output));
  for (const r of detail.returned) ctx.emit("rejected", `Kept your original wording. ${r.reason}: ${r.suggested}`);

  const id = await call<string>(ctx.db, "record_resume", {
    p_job: ctx.jobId,
    p: {
      kind: job ? "job" : "role",
      title: job ? `${job.company}, ${job.row.title}` : `${role} roles`,
      role_family: job ? job.row.role_family : "role_family" in target ? target.role_family : null,
      opportunity_id: job?.row.id ?? null,
      content, detail, profile_version: version,
    },
  });
  ctx.emit("stage", `Resume saved: ${detail.rewritten} lines reworded, ${detail.returned.length} returned to your own words`);
  return { resume_id: id, rewritten: detail.rewritten, returned: detail.returned.length };
}
