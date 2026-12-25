import { isIP } from "node:net";

const TRACKING = /^(utm_.*|gh_src|lever-.*|ref|refid|referrer|source|src|trk|trackingid|fbclid|gclid|mc_.*)$/i;

/** Sites whose terms bar automated access. We keep links to them but never fetch them. */
const NO_FETCH = ["linkedin.com", "wellfound.com", "angel.co", "glassdoor.com", "glassdoor.co.in", "indeed.com", "naukri.com"];

const onDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

export function canonicalUrl(raw: string): string {
  const url = new URL(raw);
  url.hash = "";
  url.protocol = "https:";
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/(apply|application)\/?$/i, "").replace(/\/+$/, "") || "/";
  return url.toString().replace(/\/$/, "");
}

export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase();
  if (isIP(v) === 6) {
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]!);
    // Only global unicast (2000::/3) is public; that excludes loopback, ULA, link-local and mapped hex forms.
    return !/^[23]/.test(v);
  }
  const [a = 0, b = 0] = v.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19))
  );
}

export type UrlVerdict = { ok: true; url: URL } | { ok: false; reason: string };

/** Static checks. The fetcher also checks every resolved address and redirect. */
export function checkFetchUrl(raw: string, secrets: string[] = []): UrlVerdict {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "not a valid URL" };
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:") return { ok: false, reason: "only https is allowed" };
  if (url.username || url.password || (url.port && url.port !== "443")) return { ok: false, reason: "unusual URL" };
  if (isIP(host.replace(/^\[|\]$/g, "")) || !host.includes(".") || /\.(local|internal|localhost|home|lan)$/.test(host))
    return { ok: false, reason: "not a public website" };
  if (NO_FETCH.some((d) => onDomain(host, d))) return { ok: false, reason: `${host} does not allow automated access` };
  if (raw.length > 600) return { ok: false, reason: "URL is too long" };
  const leak = leakedToken(raw, secrets);
  if (leak) return { ok: false, reason: "URL contains private profile data" };
  return { ok: true, url };
}

export function leakedToken(value: string, secrets: string[]): boolean {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    // Malformed escapes: check the raw text only.
  }
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9@]/g, "");
  const haystacks = [squash(value), squash(decoded)];
  return secrets.some((s) => squash(s).length >= 5 && haystacks.some((h) => h.includes(squash(s))));
}
