import { findPpo } from "@fairlead/core";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { pool } from "../fetch.ts";
import type { Pages } from "./match.ts";
import { checkVacancy } from "./record.ts";

/** Re-checks whether saved jobs are still open. Uses no Claude quota. */
export async function verify(ctx: JobContext, { opportunity_ids }: { opportunity_ids: string[] }) {
  const { data } = await ctx.db.from("opportunities").select("id, title, apply_url, external_id").in("id", opportunity_ids).not("apply_url", "is", null);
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
