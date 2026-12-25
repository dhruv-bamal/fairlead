// Reads the seeded public job boards for real and prints what passes the filter. Uses no Claude quota.
import { readFileSync } from "node:fs";
import { boardUrl, isJunior, MAX_YEARS, minYears, parseBoard, screenPosting, fetchDescription, type Ats } from "../packages/core/src/index.ts";
import { getJson, pool, safeFetch } from "../apps/worker/src/fetch.ts";

const boards = [...readFileSync(new URL("../supabase/migrations/20261225090100_seed_boards.sql", import.meta.url), "utf8").matchAll(/\('(\w+)', '([^']+)'\)/g)].map((m) => [m[1] as Ats, m[2]!] as const);
const started = Date.now();
let failed = 0;
const hits = (await pool(boards, 6, async ([ats, slug]) => {
  try {
    return parseBoard(ats, slug, (await getJson(boardUrl(ats, slug))).body).filter((p) => screenPosting(p));
  } catch (e) {
    failed++;
    console.log("failed", ats, slug, (e as Error).message);
    return [];
  }
})).flat();
const read = await pool(hits, 6, async (p) => ({ p, years: minYears(await fetchDescription(p, getJson).catch(() => "")) }));
const fit = read.filter((r) => (r.years ?? 0) <= MAX_YEARS).sort((a, b) => Number(isJunior(b.p.title)) - Number(isJunior(a.p.title)));
console.log(`${boards.length} boards, ${failed} failed, ${hits.length} titles fit, ${fit.length} within ${MAX_YEARS} years, ${((Date.now() - started) / 1000).toFixed(1)}s`);
for (const { p, years } of fit.slice(0, 25)) console.log([p.externalId.split(":")[1], p.title, p.location.slice(0, 40), `${years ?? "?"}y`, p.postedOn].join(" | "));
for (const bad of ["https://localtest.me/", "https://127.0.0.1.nip.io/"]) console.log("private DNS:", bad, await safeFetch(bad).then(() => "FETCHED (bad)", (e) => e.message));
