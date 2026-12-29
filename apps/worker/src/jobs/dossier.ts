import { dossierClaim, gradeDossier, linkKey, privateTokens, ROLE_FAMILIES, type ContactKind, type Dossier, type RoleFamily, type Seen } from "@fairlead/core";
import { checkFetchUrl } from "@fairlead/core/urls";
import { MODELS } from "../claude.ts";
import type { JobContext } from "../context.ts";
import { call } from "../db.ts";
import { pool } from "../fetch.ts";
import { errorText } from "../log.ts";
import { dossierSystem, untrusted } from "../prompts.ts";
import { loadProfile } from "./discover.ts";
import { readPosting } from "./posting.ts";

const LIMITS = { searches: 8, fetches: 8 };
const MAX_PAGES = 20;

export type Contact = { id: string; name: string; title: string; kind: ContactKind; has_email: boolean; has_profile: boolean };
const NOT_CHOSEN = "Shortlist this job first. Detailed research is only for jobs you chose.";
export const isNotChosen = (e: unknown) => errorText(e).includes(NOT_CHOSEN);
/** People already known at the company. The database refuses this for a job that is not shortlisted. */
export const knownPeople = (ctx: JobContext, opportunity: string) =>
  call<Contact[]>(ctx.db, "plan_contacts", { p_job: ctx.jobId, p_opportunity: opportunity }).catch((e) => {
    throw errorText(e).includes("not_shortlisted") ? new Error(NOT_CHOSEN) : e;
  });

/** Opens each named source again, so code can look for the quotes itself. */
export async function readSources(ctx: JobContext, claims: { source_url: string }[]): Promise<Seen["pages"]> {
  const pages: Seen["pages"] = new Map();
  const urls = new Map(claims.flatMap(({ source_url }) => { const key = linkKey(source_url); return key && checkFetchUrl(source_url).ok ? [[key, source_url] as const] : []; }));
  await pool([...urls].slice(0, MAX_PAGES), 5, async ([key, url]) => {
    const page = await ctx.getPageText(url).catch(() => null);
    if (page?.status === 200) pages.set(key, { text: page.text, links: page.links ?? [] });
  });
  return pages;
}
/** Research older than this is done again. */
const FRESH_DAYS = 30;
export const freshDossier = (company: { dossier: unknown; dossier_at: string | null }): Dossier | null =>
  company.dossier && company.dossier_at && Date.now() - Date.parse(company.dossier_at) <= FRESH_DAYS * 86_400_000 ? (company.dossier as Dossier) : null;

/** This run has web access, so it is told about the company and the job, and nothing about you. */
export async function researchCompany(ctx: JobContext, job: Awaited<ReturnType<typeof readPosting>>): Promise<Dossier> {
  const { profile } = await loadProfile(ctx);
  const { company, row } = job;
  // Fails here, before any Claude usage, when the job is not shortlisted.
  await knownPeople(ctx, row.id);
  ctx.emit("stage", `Claude is researching ${company.name}`);
  const hits: Seen["hits"] = [];
  const visited = new Set<string>();
  const run = await ctx.runClaude({
    model: MODELS.dossier, system: dossierSystem, maxTurns: 32, web: LIMITS, schema: dossierClaim, secrets: privateTokens(profile),
    signal: ctx.signal, onQuota: ctx.onQuota, onHits: (found) => hits.push(...found),
    onActivity: (kind, message, url) => {
      const key = kind === "fetch" && url ? linkKey(url) : null;
      if (key) visited.add(key);
      ctx.emit(kind, message, url);
    },
    onDenied: (tool, reason) => ctx.emit("rejected", `Blocked ${tool}: ${reason}`),
    prompt: `Research this employer. You have at most ${LIMITS.searches} searches and ${LIMITS.fetches} page reads.\n\n${untrusted("employer", {
      company: company.name, website: company.website, open_role: row.title, kind_of_role: ROLE_FAMILIES[row.role_family as RoleFamily], posting_url: row.apply_url, posting: job.text.full_text?.slice(0, 5000) ?? job.text.summary,
    })}`,
  });
  ctx.usage.push(run.usage);
  const claim = dossierClaim.parse(run.output);

  ctx.emit("stage", "Checking each source");
  const pages = await readSources(ctx, [...claim.facts, ...claim.people]);
  // The posting was already read through the employer's hiring system, which works even when its page needs scripts.
  const own = row.apply_url && linkKey(row.apply_url);
  if (own && job.text.full_text) pages.set(own, { text: `${company.name}\n${job.text.full_text}`, links: pages.get(own)?.links ?? [] });

  const { dossier, people, dropped } = gradeDossier(claim, company.name, { pages, hits, visited });
  for (const d of dropped) ctx.emit("rejected", `Left out: ${d}`);
  await call(ctx.db, "record_dossier", { p_job: ctx.jobId, p_opportunity: row.id, p_dossier: dossier, p_people: people });
  const verified = dossier.facts.filter((f) => f.status === "verified").length;
  ctx.emit("found", `Saved ${dossier.facts.length} facts (${verified} verified) and ${people.length} ${people.length === 1 ? "person" : "people"}`);
  return dossier;
}

export async function dossierJob(ctx: JobContext, { opportunity_id }: { opportunity_id: string }) {
  const dossier = await researchCompany(ctx, await readPosting(ctx, opportunity_id, "This job has closed, so the company was not researched."));
  return { facts: dossier.facts.length };
}
