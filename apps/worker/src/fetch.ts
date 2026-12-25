import { lookup as dnsLookup } from "node:dns";
import { request } from "node:https";
import type { LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { checkFetchUrl, isPrivateAddress } from "@fairlead/core/urls";
import { htmlToText, type GetJson } from "@fairlead/core";

const UA = "Mozilla/5.0 (compatible; FairleadBot/0.1; personal job search)";

/** Resolves and checks in the same step the socket uses, so DNS cannot change in between. */
const publicLookup: LookupFunction = (host, options, done) => {
  dnsLookup(host, { ...options, all: true }, (err, addresses) => {
    if (err) return done(err, "", 4);
    const bad = addresses.find((a) => isPrivateAddress(a.address));
    if (bad || !addresses.length) return done(Object.assign(new Error("blocked: private address"), { code: "EBLOCKED" }), "", 4);
    if (options.all) return (done as unknown as (e: null, a: typeof addresses) => void)(null, addresses);
    done(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export type Page = { status: number; body: string; url: string };

export async function safeFetch(raw: string, opts: { maxBytes?: number; timeoutMs?: number; accept?: string } = {}): Promise<Page> {
  const { maxBytes = 3_000_000, timeoutMs = 12_000, accept = "text/html,application/json" } = opts;
  const signal = AbortSignal.timeout(timeoutMs);
  let target = raw;
  for (let hop = 0; hop < 5; hop++) {
    const verdict = checkFetchUrl(target);
    if (!verdict.ok) throw new Error(`blocked: ${verdict.reason}`);
    const res = await once(verdict.url, { maxBytes, signal, accept });
    if (res.location) target = new URL(res.location, verdict.url).toString();
    else return { status: res.status, body: res.body, url: verdict.url.toString() };
  }
  throw new Error("too many redirects");
}

function once(url: URL, o: { maxBytes: number; signal: AbortSignal; accept: string }) {
  return new Promise<{ status: number; body: string; location?: string }>((resolve, reject) => {
    const req = request(
      url,
      { lookup: publicLookup, signal: o.signal, headers: { "user-agent": UA, accept: o.accept, "accept-encoding": "gzip, br, deflate" } },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ status, body: "", location: res.headers.location });
        }
        const enc = res.headers["content-encoding"];
        const inflate = enc === "gzip" ? createGunzip() : enc === "br" ? createBrotliDecompress() : enc === "deflate" ? createInflate() : null;
        const stream = inflate ? res.pipe(inflate) : res;
        res.on("error", reject);
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("data", (c: Buffer) => {
          size += c.length;
          if (size > o.maxBytes) {
            req.destroy();
            return reject(new Error("response is too large"));
          }
          chunks.push(c);
        });
        stream.on("end", () => resolve({ status, body: Buffer.concat(chunks).toString("utf8") }));
        stream.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

export const getJson: GetJson = async (url) => {
  const res = await safeFetch(url, { accept: "application/json", maxBytes: 25_000_000, timeoutMs: 20_000 });
  return { status: res.status, body: res.status === 200 ? JSON.parse(res.body) : null };
};

export const getPageText = async (url: string) => {
  const res = await safeFetch(url);
  // Links are kept so a person's profile or address can be checked against the page that shows it.
  const links = [...res.body.matchAll(/href\s*=\s*["'](https:\/\/[^"']{4,600}|mailto:[^"'?]{4,200})/gi)].slice(0, 2000).map((m) => m[1]!.replace(/&amp;/g, "&"));
  return { status: res.status, text: htmlToText(res.body), links };
};

export async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}
