import { checkFetchUrl, leakedToken } from "@fairlead/core/urls";

export type Limits = { searches: number; fetches: number };
type Decision = { allow: true; kind: "search" | "fetch" | "record"; message: string; url?: string } | { allow: false; reason: string };

export const RECORD_TOOL = "mcp__fairlead__record_opportunity";

/**
 * Runs in this process before every tool call Claude makes. It holds even if a web
 * page talks Claude into something, because the page cannot change this code.
 */
export function createGuard(secrets: string[], limits: Limits) {
  const used: Limits = { searches: 0, fetches: 0 };
  return {
    used,
    decide(tool: string, input: Record<string, unknown>): Decision {
      if (tool === RECORD_TOOL) return { allow: true, kind: "record", message: "" };
      if (tool === "WebSearch") {
        const query = String(input.query ?? "");
        if (leakedToken(query, secrets)) return { allow: false, reason: "The query contains private profile data." };
        if (used.searches >= limits.searches) return { allow: false, reason: "Search budget used. Record what you have and finish." };
        used.searches++;
        return { allow: true, kind: "search", message: query };
      }
      if (tool === "WebFetch") {
        const url = String(input.url ?? "");
        const verdict = checkFetchUrl(url, secrets);
        if (!verdict.ok) return { allow: false, reason: `Not allowed: ${verdict.reason}. Use the search result text instead.` };
        if (leakedToken(String(input.prompt ?? ""), secrets)) return { allow: false, reason: "The request contains private profile data." };
        if (used.fetches >= limits.fetches) return { allow: false, reason: "Page budget used. Record what you have and finish." };
        used.fetches++;
        return { allow: true, kind: "fetch", message: verdict.url.hostname, url };
      }
      return { allow: false, reason: `${tool} is not available in this run.` };
    },
  };
}
