import { dailyDigest, type DailyItems } from "@fairlead/core";
import { siteUrl } from "../config.ts";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { errorText } from "../log.ts";
import { syncMail } from "./mail.ts";
import { istDate } from "./strategy.ts";
import { verify } from "./verify.ts";

/** Once a day: reads new email, re-checks jobs you have not applied to yet, and puts one reminder in your inbox. It never searches for jobs. */
export async function dailyJob(ctx: JobContext) {
  const gmail = ctx.gmail();
  let mail: Record<string, unknown> | null = null;
  // One part failing does not stop the others.
  if (gmail) mail = await syncMail(ctx).catch((e) => { ctx.signal.throwIfAborted(); ctx.emit("error", `Email was not read: ${errorText(e)}`); return null; });
  ctx.signal.throwIfAborted();

  const items = () => call<DailyItems>(ctx.db, "daily_items", { p_job: ctx.jobId });
  const { recheck } = await items();
  if (recheck.length) {
    ctx.emit("stage", `Checking whether ${recheck.length} ${recheck.length === 1 ? "job is" : "jobs are"} still open`);
    await verify(ctx, { opportunity_ids: recheck });
  }

  const due = await items();
  const digest = dailyDigest(due, istDate(), siteUrl());
  let reminded = false;
  if (digest && due.reminders && gmail?.can.remind) {
    reminded = await gmail.remind(digest).then(() => true, (e) => { ctx.emit("error", `The reminder was not added: ${errorText(e)}`); return false; });
    if (reminded) await call(ctx.db, "record_reminder", { p_job: ctx.jobId });
  }
  ctx.emit("stage", digest ? `${digest.count} ${digest.count === 1 ? "thing" : "things"} due${reminded ? ", reminder added to your inbox" : ""}` : "Nothing is due today");
  return { ...mail, checked: recheck.length, due: digest?.count ?? 0, reminded };
}
