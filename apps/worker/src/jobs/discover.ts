import {
  boardUrl, discoveryBrief, fetchDescription, isJunior, jobInEmail, MAX_YEARS, minYears, parseBoard, profileSchema, screenPosting,
  type Ats, type Posting,
} from "@fairlead/core";
import { privateTokens } from "@fairlead/core";
import { canonicalUrl } from "@fairlead/core/urls";
import { MODELS, QuotaError } from "../claude.ts";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { pool } from "../fetch.ts";
import { errorText } from "../log.ts";
import { extractSystem, researchSystem, untrusted } from "../prompts.ts";
import { matchOpportunities, type Pages } from "./match.ts";
import { createRecorder, type Applied } from "./record.ts";

const MAX_CANDIDATES = 24;

export async function loadProfile(ctx: JobContext) {
  const { data, error } = await ctx.db.from("profile").select("data, version").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Add your profile before searching.");
  return { profile: profileSchema.parse(data.data), version: data.version as number };
}

/** Read by code and never shown to Claude, because emails are written by strangers and this run can open web pages. */
async function appliedByEmail(ctx: JobContext): Promise<Applied[]> {
  type Row = Parameters<typeof jobInEmail>[0] & Pick<Applied, "on" | "fill">;
  const rows = await call<Row[]>(ctx.db, "applied_by_email", { p_job: ctx.jobId });
  return rows.map((e) => ({ ...jobInEmail(e), on: e.on, fill: e.fill }));
}

/** Step 1: read employers' public job boards. Uses no Claude quota. */
async function sweepBoards(ctx: JobContext): Promise<Posting[]> {
  const [{ data: boards }, { data: seen }] = await Promise.all([
    ctx.db.from("company_boards").select("ats, slug").eq("active", true).limit(400),
    ctx.db.from("opportunities").select("canonical_url, external_id").order("discovered_at", { ascending: false }).limit(1000),
  ]);
  const known = new Set((seen ?? []).flatMap((o) => [o.canonical_url, o.external_id]));
  ctx.emit("stage", `Reading ${boards?.length ?? 0} company job boards`);
  let failed = 0;
  let total = 0;
  const hits = await pool(boards ?? [], 6, async ({ ats, slug }) => {
    if (ctx.signal.aborted) return [];
    try {
      const { status, body } = await ctx.getJson(boardUrl(ats as Ats, slug));
      if (status !== 200) throw new Error(`HTTP ${status}`);
      const all = parseBoard(ats as Ats, slug, body);
      total += all.length;
      const fit = all.filter((p) => screenPosting(p) && !known.has(p.externalId) && !known.has(canonicalUrl(p.url)));
      if (fit.length) ctx.emit("board", `${slug}: ${fit.length} possible of ${all.length} jobs`);
      await call(ctx.db, "record_board", { p_ats: ats, p_slug: slug, p_error: null, p_added_by: "seed" }).catch(() => {});
      return fit;
    } catch (e) {
      failed++;
      await call(ctx.db, "record_board", { p_ats: ats, p_slug: slug, p_error: errorText(e), p_added_by: "seed" }).catch(() => {});
      return [];
    }
  });
  const fresh = hits
    .flat()
    .sort((a, b) => Number(isJunior(b.title)) - Number(isJunior(a.title)) || (b.postedOn ?? "").localeCompare(a.postedOn ?? ""))
    .slice(0, MAX_CANDIDATES * 2);
  const read = await pool(fresh, 6, async (p) => ({ ...p, description: await fetchDescription(p, ctx.getJson).catch(() => "") }));
  const suitable = read.filter((p) => p.description && (minYears(p.description) ?? 0) <= MAX_YEARS).slice(0, MAX_CANDIDATES);
  ctx.emit("stage", `Checked ${total} jobs; ${suitable.length} are worth a closer look${failed ? `; ${failed} boards did not respond` : ""}`);
  return suitable;
}

export async function discover(ctx: JobContext, { target }: { target: number }) {
  const { profile } = await loadProfile(ctx);
  const brief = discoveryBrief(profile);
  const secrets = privateTokens(profile);
  const applied = await appliedByEmail(ctx);
  const added: string[] = [];
  const pages: Pages = new Map();
  const shared = {
    secrets, signal: ctx.signal, onQuota: ctx.onQuota,
    onActivity: (kind: "search" | "fetch", message: string, url?: string) => ctx.emit(kind, message, url),
    onDenied: (tool: string, reason: string) => ctx.emit("rejected", `Blocked ${tool}: ${reason}`),
  };
  let problem: unknown = null;

  try {
    const candidates = await sweepBoards(ctx);
    if (candidates.length) {
      ctx.emit("stage", "Claude is reviewing the board postings");
      const fromBoards = createRecorder(ctx, {
        target: Math.ceil(target * 0.6),
        known: new Map(candidates.map((p) => [canonicalUrl(p.url), p])),
        sourceKind: "board", applied,
      });
      const list = candidates.map((p) => ({ apply_url: p.url, title: p.title, location: p.location, posted_on: p.postedOn, text: p.description.slice(0, 6000) }));
      try {
        const run = await ctx.runClaude({
          ...shared, model: MODELS.extract, system: extractSystem, maxTurns: 14, onRecord: fromBoards.record,
          prompt: `Candidate brief:\n${brief}\n\nSave at most ${Math.ceil(target * 0.6)}. Use each posting's apply_url as both apply_url and source_url.\n\n${untrusted("postings", list)}`,
        });
        ctx.usage.push(run.usage);
      } finally {
        added.push(...fromBoards.added);
        for (const [id, text] of fromBoards.pages) pages.set(id, text);
      }
    }

    if (added.length < target && !ctx.signal.aborted) {
      ctx.emit("stage", "Claude is searching the web");
      const { data: recent } = await ctx.db.from("opportunities").select("title, companies(name)").order("discovered_at", { ascending: false }).limit(60);
      const remaining = target - added.length;
      const fromWeb = createRecorder(ctx, { target: remaining, sourceKind: "web", applied });
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      try {
        const run = await ctx.runClaude({
          ...shared, model: MODELS.research, system: researchSystem, maxTurns: 45, web: { searches: 14, fetches: 24 }, onRecord: fromWeb.record,
          prompt: `Today is ${today}.\n\nCandidate brief:\n${brief}\n\nFind up to ${remaining} suitable openings. You have at most 14 searches and 24 page reads.\n\nAlready saved, do not repeat:\n${untrusted("saved", (recent ?? []).map((r) => `${r.title} at ${(r.companies as unknown as { name: string } | null)?.name}`))}`,
        });
        ctx.usage.push(run.usage);
      } finally {
        added.push(...fromWeb.added);
        for (const [id, text] of fromWeb.pages) pages.set(id, text);
      }
    }
  } catch (e) {
    // Postings already saved are still worth scoring, so remember the problem and carry on.
    if (!added.length) throw e;
    problem = e;
    ctx.emit("error", errorText(e));
  }

  if (added.length && !ctx.signal.aborted) {
    await matchOpportunities(ctx, { opportunity_ids: added }, pages).catch((e) => {
      throw e instanceof QuotaError ? e : new Error(`Found and saved ${added.length} ${added.length === 1 ? "job" : "jobs"}, but scoring failed: ${errorText(e)}`);
    });
  }
  if (problem) throw problem;
  return { found: added.length, target };
}
