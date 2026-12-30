import {
  checkAtsVacancy, companyKey, dedupeKey, findPpo, gradeEvidence, looksClosed, opportunityClaim, parseAtsUrl, sameJob,
  type EvidenceField, type Posting,
} from "@fairlead/core";
import { canonicalUrl, checkFetchUrl } from "@fairlead/core/urls";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { errorText } from "../log.ts";

/** A job that an email shows you applied to. fill is that job in Fairlead when it still has no posting. */
export type Applied = { company: string; title: string; on: string; fill: string | null };
type Vacancy = "open" | "closed" | "unverified";
export type Checked = { vacancy: Vacancy; note: string; page: string | null; posting: Posting | null };

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Decides vacancy from sources the worker reads itself. When unsure, the answer is "unverified". */
export async function checkVacancy(ctx: Pick<JobContext, "getJson" | "getPageText">, url: string, title: string, externalId?: string | null): Promise<Checked> {
  const [ats, slug, id] = externalId?.split(":") ?? [];
  const ref = ats && slug && id ? { ats: ats as "greenhouse" | "lever" | "ashby", slug, id } : parseAtsUrl(url);
  if (ref) {
    const result = await checkAtsVacancy(ref, ctx.getJson).catch(() => null);
    if (result)
      return {
        vacancy: result.open ? "open" : "closed",
        note: result.open ? "Listed in the employer's hiring system" : "No longer in the employer's hiring system",
        page: result.posting?.description ?? null,
        posting: result.posting,
      };
  }
  const allowed = checkFetchUrl(url);
  if (!allowed.ok) return { vacancy: "unverified", note: `Could not check: ${allowed.reason}`, page: null, posting: null };
  try {
    const { status, text } = await ctx.getPageText(url);
    if (status === 404 || status === 410) return { vacancy: "closed", note: `The page returns ${status}`, page: null, posting: null };
    if (status !== 200) return { vacancy: "unverified", note: `The page returned ${status}`, page: null, posting: null };
    if (looksClosed(text)) return { vacancy: "closed", note: "The page says applications are closed", page: text, posting: null };
    if (plain(text).includes(plain(title))) return { vacancy: "open", note: "The page is live and shows this title", page: text, posting: null };
    return { vacancy: "unverified", note: "The page is live but its content could not be read", page: text, posting: null };
  } catch (e) {
    return { vacancy: "unverified", note: `Could not open the page: ${errorText(e).slice(0, 120)}`, page: null, posting: null };
  }
}

/** Handles one posting submitted by Claude: check it, grade it, save it, and say what happened. */
export function createRecorder(
  ctx: JobContext,
  opts: { target: number; known?: Map<string, Posting>; pasted?: { url: string; text: string; opportunity_id?: string }; applied?: Applied[]; sourceKind: "board" | "web" | "manual" },
) {
  const added: string[] = [];
  const pages = new Map<string, string>();
  const record = async (input: unknown): Promise<string> => {
    if (added.length >= opts.target) return "Target reached. Stop now.";
    const parsed = opportunityClaim.safeParse(input);
    if (!parsed.success) return `Not saved. Fix these fields: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 600)}`;
    let claim = parsed.data;
    if (opts.pasted) claim = { ...claim, apply_url: opts.pasted.url, source_url: opts.pasted.url };

    const known = opts.known?.get(canonicalUrl(claim.apply_url));
    if (opts.known && !known) return "Not saved. apply_url must be one of the URLs in the list you were given.";
    const checked = await checkVacancy(ctx, claim.apply_url, claim.title, known?.externalId);
    const label = `${claim.title} at ${claim.company}`;
    if (checked.vacancy === "closed" && !opts.pasted) {
      ctx.emit("rejected", `${label}: ${checked.note.toLowerCase()}`, claim.apply_url);
      return "Not saved: this posting is closed. Look for another.";
    }

    // The hiring system's own fields beat anything Claude read or wrote.
    const authoritative: EvidenceField[] = [];
    const posting = checked.posting ?? known ?? null;
    if (posting) {
      claim = { ...claim, title: posting.title, location: posting.location || claim.location, posted_on: posting.postedOn ?? claim.posted_on };
      if (posting.location) authoritative.push("location");
      if (posting.postedOn) authoritative.push("posted_on");
    }
    const applied = opts.applied?.filter((a) => sameJob(a, claim)) ?? [];
    const fill = applied.find((a) => a.fill)?.fill ?? null;
    if (applied[0] && !fill) {
      const on = new Date(applied[0].on).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
      ctx.emit("duplicate", `${label}: you already applied, says an email from ${on}`, claim.apply_url);
      return "The student already applied to this job. Look for a different posting.";
    }
    const page = opts.pasted?.text ?? checked.page ?? known?.description ?? null;
    const ppo = claim.ppo === "unknown" && page ? findPpo(page) : null;
    if (ppo) claim = { ...claim, ppo: "yes", quotes: { ...claim.quotes, ppo } };
    const evidence = gradeEvidence(claim, page, authoritative);
    const externalId = posting?.externalId ?? null;
    const { quotes: _quotes, company_summary, company_stage, ...fields } = claim;
    const result = await call<{ id: string; outcome: "new" | "duplicate" }>(ctx.db, "record_opportunity", {
      p_job: ctx.jobId,
      p: {
        ...fields,
        company_key: companyKey(claim.company),
        company_basics: { ...(company_summary && { summary: company_summary }), ...(company_stage && { stage: company_stage }) },
        canonical_url: canonicalUrl(claim.apply_url),
        external_id: externalId,
        dedupe_key: dedupeKey(claim.company, claim.title, claim.location),
        evidence,
        vacancy: checked.vacancy,
        verification_note: checked.note,
        source_kind: opts.sourceKind,
        fill: opts.pasted?.opportunity_id ?? fill,
      },
    });
    if (result.outcome === "duplicate") {
      ctx.emit("duplicate", `${label} was already saved`, claim.apply_url);
      return "Already saved earlier. Look for a different posting.";
    }
    added.push(result.id);
    if (page) pages.set(result.id, page);
    ctx.emit("found", `${label} (${checked.vacancy})`, claim.apply_url);
    if (externalId) {
      const [ats, slug] = externalId.split(":");
      await call(ctx.db, "record_board", { p_ats: ats, p_slug: slug, p_error: null, p_added_by: "discovery" }).catch(() => {});
    }
    return added.length >= opts.target ? "Saved. Target reached. Stop now." : `Saved (${checked.vacancy}). ${opts.target - added.length} more at most.`;
  };
  return { record, added, pages };
}
