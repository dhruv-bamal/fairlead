const TRACKING = /^(utm_.*|gh_src|lever-.*|ref|refid|referrer|source|src|trk|trackingid|fbclid|gclid|mc_.*)$/i;

/** One spelling per page. Kept apart from the network checks, so browser code can use it too. */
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
