import type { Posting } from "./screen.ts";

export type Ats = "greenhouse" | "lever" | "ashby";
export type GetJson = (url: string) => Promise<{ status: number; body: unknown }>;
type Ref = { ats: Ats; slug: string; id: string };

const SLUG = /^[A-Za-z0-9._-]{1,80}$/;
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const day = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(str(v)) ? str(v).slice(0, 10) : null);

export function htmlToText(html: string): string {
  const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", rsquo: "'", lsquo: "'", ndash: "-", mdash: "-", bull: "•" };
  const decode = (s: string) =>
    s
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
      .replace(/&(\w+);/g, (m, n) => entities[n] ?? m);
  // Greenhouse returns escaped HTML, so decode once before stripping tags.
  const source = /&lt;\w/.test(html) ? decode(html) : html;
  return decode(
    source
      .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|li|h\d|tr)>|<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

export function parseAtsUrl(raw: string): Ref | null {
  const url = new URL(raw);
  const parts = url.pathname.split("/").filter(Boolean);
  const host = url.hostname.toLowerCase();
  let ref: Ref | null = null;
  if (/(^|\.)greenhouse\.io$/.test(host) && parts[1] === "jobs" && parts[2]) ref = { ats: "greenhouse", slug: parts[0]!, id: parts[2] };
  else if (/^jobs\.(eu\.)?lever\.co$/.test(host) && parts[1]) ref = { ats: "lever", slug: parts[0]!, id: parts[1] };
  else if (host === "jobs.ashbyhq.com" && parts[1]) ref = { ats: "ashby", slug: decodeURIComponent(parts[0]!), id: parts[1] };
  return ref && SLUG.test(ref.slug) && SLUG.test(ref.id) ? ref : null;
}

export const boardUrl = (ats: Ats, slug: string) =>
  ({
    greenhouse: `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`,
    lever: `https://api.lever.co/v0/postings/${slug}?mode=json`,
    ashby: `https://api.ashbyhq.com/posting-api/job-board/${slug}`,
  })[ats];

export function parseBoard(ats: Ats, slug: string, body: unknown): Posting[] {
  const jobs = Array.isArray(body) ? body : rec(body).jobs;
  if (!Array.isArray(jobs)) throw new Error("unexpected board response");
  return jobs.map(rec).flatMap((j) => {
    const externalId = `${ats}:${slug}:${String(j.id)}`;
    const cat = rec(j.categories);
    const extra = Array.isArray(j.secondaryLocations) ? j.secondaryLocations.map((l) => str(rec(l).location)) : [];
    const all = Array.isArray(cat.allLocations) ? cat.allLocations.map(str) : [];
    const posting: Posting =
      ats === "greenhouse"
        ? { externalId, title: str(j.title), location: str(rec(j.location).name), url: str(j.absolute_url), postedOn: day(j.first_published), description: htmlToText(str(j.content)) }
        : ats === "lever"
          ? {
              externalId, title: str(j.text), url: str(j.hostedUrl), description: [str(j.descriptionPlain), ...(Array.isArray(j.lists) ? j.lists.map((l) => `${str(rec(l).text)}\n${htmlToText(str(rec(l).content))}`) : [])].join("\n"),
              location: [str(cat.location), ...all].filter((l, i, a) => l && a.indexOf(l) === i).join("; "),
              postedOn: typeof j.createdAt === "number" ? new Date(j.createdAt).toISOString().slice(0, 10) : null,
            }
          : { externalId, title: str(j.title), url: str(j.jobUrl), description: str(j.descriptionPlain), postedOn: day(j.publishedAt), location: [str(j.location), ...extra, j.isRemote === true ? "Remote" : ""].filter(Boolean).join("; ") };
    return posting.title && posting.url.startsWith("https://") ? [posting] : [];
  });
}

/** Greenhouse list responses omit descriptions; everything else already has them. */
export async function fetchDescription(p: Posting, get: GetJson): Promise<string> {
  const [ats, slug, id] = p.externalId.split(":");
  if (ats !== "greenhouse" || p.description) return p.description;
  const { status, body } = await get(`${boardUrl("greenhouse", slug!)}/${id}`);
  return status === 200 ? htmlToText(str(rec(body).content)) : "";
}

/** Authoritative vacancy check: the employer's own hiring system says whether the job is listed. */
export async function checkAtsVacancy(ref: Ref, get: GetJson): Promise<{ open: boolean; posting: Posting | null } | null> {
  if (ref.ats === "ashby") {
    const { status, body } = await get(boardUrl("ashby", ref.slug));
    if (status !== 200) return null;
    const posting = parseBoard("ashby", ref.slug, body).find((p) => p.externalId.endsWith(`:${ref.id}`)) ?? null;
    return { open: !!posting, posting };
  }
  const base = ref.ats === "greenhouse" ? `${boardUrl("greenhouse", ref.slug)}/${ref.id}` : `https://api.lever.co/v0/postings/${ref.slug}/${ref.id}?mode=json`;
  const { status, body } = await get(base);
  if (status === 404) return { open: false, posting: null };
  if (status !== 200) return null;
  return { open: true, posting: parseBoard(ref.ats, ref.slug, [body])[0] ?? null };
}
