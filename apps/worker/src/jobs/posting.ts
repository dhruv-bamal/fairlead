import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { checkVacancy } from "./record.ts";

/** Reads the full posting again, because only a short summary of it is saved. Stops early when the job has closed. */
export async function readPosting(ctx: JobContext, id: string, ifClosed: string) {
  const { data: o, error } = await ctx.db
    .from("opportunities")
    .select("id, title, role_family, description, skills, experience_text, eligibility, posted_on, deadline_on, apply_url, external_id, companies(name, website, dossier, dossier_at)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!o) throw new Error("That job is no longer saved.");
  if (!o.apply_url) throw new Error("This job was added from an email. Open it and paste its posting first.");
  ctx.emit("stage", "Reading the full posting", o.apply_url);
  const checked = await checkVacancy(ctx, o.apply_url, o.title, o.external_id);
  await call(ctx.db, "record_verification", { p_job: ctx.jobId, p_opportunity: o.id, p_vacancy: checked.vacancy, p_note: checked.note });
  if (checked.vacancy === "closed") throw new Error(ifClosed);
  const { title, description, skills, experience_text, eligibility } = o;
  return {
    row: o,
    check: `${checked.vacancy === "open" ? "Open today" : "Could not be confirmed today"}: ${checked.note}`,
    company: o.companies as unknown as { name: string; website: string | null; dossier: unknown; dossier_at: string | null },
    text: { title, summary: description, skills, experience: experience_text, eligibility, full_text: checked.page?.slice(0, 9000) ?? null },
  };
}
