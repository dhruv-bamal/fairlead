import { join } from "node:path";
import { createSdkMcpServer, query, tool, type SDKRateLimitInfo } from "@anthropic-ai/claude-agent-sdk";
import { opportunityClaim } from "@fairlead/core";
import { z } from "zod";
import { HOME_DIR } from "./config.ts";
import { createGuard, RECORD_TOOL, type Limits } from "./guard.ts";

/** Cheapest model that does each step well. Research needs judgement across many tool calls. */
export const MODELS = { extract: "haiku", research: "sonnet", match: "sonnet", tailor: "sonnet", dossier: "sonnet", strategy: "sonnet", prepare: "sonnet", mail: "haiku", reply: "sonnet" } as const;

export type Usage = { model: string; turns: number; input_tokens: number; output_tokens: number };
/** summary is the search tool's own wording about all its results, so it is weaker than words from a page. */
export type SearchHit = { url: string; title: string; text: string; summary?: string };
export type RunOptions = {
  model: string;
  system: string;
  prompt: string;
  maxTurns: number;
  web?: Limits;
  secrets?: string[];
  onRecord?: (input: unknown) => Promise<string>;
  schema?: z.ZodType;
  onActivity?: (kind: "search" | "fetch", message: string, url?: string) => void;
  onDenied?: (tool: string, reason: string) => void;
  /** Raw search results, so code can check that a person or page was really found. */
  onHits?: (hits: SearchHit[]) => void;
  onQuota?: (info: SDKRateLimitInfo) => void;
  signal?: AbortSignal;
};
export type RunResult = { output: unknown; usage: Usage };
export type RunClaude = (options: RunOptions) => Promise<RunResult>;

export class QuotaError extends Error {
  constructor(readonly resetsAt: number | null) {
    super(`Claude usage limit reached.${resetsAt ? ` It resets at ${new Date(resetsAt * 1000).toISOString()}.` : ""}`);
  }
}

/** Reads the search tool's own output. Anything in an unexpected shape is ignored. */
export function searchHits(response: unknown): SearchHit[] {
  const results = (response as { results?: unknown } | null)?.results;
  const list = Array.isArray(results) ? results : [];
  const summary = list.filter((r) => typeof r === "string").join("\n").slice(0, 20_000);
  return list.flatMap((r) => (Array.isArray(r?.content) ? r.content : [])).flatMap((h) =>
    typeof h?.url === "string" && typeof h?.title === "string" ? [{ url: h.url, title: h.title, text: typeof h.snippet === "string" ? h.snippet.slice(0, 20_000) : "", summary }] : []);
}

export const makeRunClaude =
  (token: string): RunClaude =>
  async (o) => {
    const guard = createGuard(o.secrets ?? [], o.web ?? { searches: 0, fetches: 0 });
    const abort = new AbortController();
    o.signal?.addEventListener("abort", () => abort.abort(), { once: true });
    const builtIn = o.web ? ["WebSearch", "WebFetch"] : [];
    const record = o.onRecord;
    const run = query({
      prompt: o.prompt,
      options: {
        abortController: abort,
        model: o.model,
        systemPrompt: o.system,
        maxTurns: o.maxTurns,
        // Isolation: no files, no shell, no user settings, no other MCP servers, no saved transcript.
        tools: builtIn,
        allowedTools: record ? [...builtIn, RECORD_TOOL] : builtIn,
        permissionMode: "dontAsk",
        permissionPrompts: "none",
        settingSources: [],
        strictMcpConfig: true,
        persistSession: false,
        cwd: join(HOME_DIR, "empty"),
        // Replaces the whole environment, so an API key on this Mac can never be billed by accident.
        env: {
          PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
          HOME: process.env.HOME,
          TMPDIR: process.env.TMPDIR,
          CLAUDE_CONFIG_DIR: join(HOME_DIR, "claude"),
          CLAUDE_CODE_OAUTH_TOKEN: token,
          CLAUDE_AGENT_SDK_CLIENT_APP: "fairlead/0.1.0",
        },
        ...(record && {
          mcpServers: {
            fairlead: createSdkMcpServer({
              name: "fairlead",
              version: "1.0.0",
              tools: [
                tool(
                  "record_opportunity",
                  "Save one job posting. The worker re-checks the vacancy and every quote itself, then replies with the outcome.",
                  opportunityClaim.shape,
                  async (args) => ({ content: [{ type: "text", text: await record(args) }] }),
                ),
              ],
            }),
          },
        }),
        // Claude's program only understands draft 7. Zod writes a newer draft unless told otherwise.
        ...(o.schema && { outputFormat: { type: "json_schema" as const, schema: z.toJSONSchema(o.schema, { io: "input", target: "draft-7" }) as Record<string, unknown> } }),
        hooks: {
          PostToolUse: [
            { hooks: [async (input) => { if (input.hook_event_name === "PostToolUse" && input.tool_name === "WebSearch") o.onHits?.(searchHits(input.tool_response)); return {}; }] },
          ],
          PreToolUse: [
            {
              hooks: [
                async (input) => {
                  if (input.hook_event_name !== "PreToolUse") return {};
                  if (input.tool_name === "StructuredOutput" && o.schema) return {};
                  const d = guard.decide(input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>);
                  if (d.allow && d.kind !== "record") o.onActivity?.(d.kind, d.message, d.url);
                  if (!d.allow) o.onDenied?.(input.tool_name, d.reason);
                  return {
                    hookSpecificOutput: {
                      hookEventName: "PreToolUse",
                      permissionDecision: d.allow ? "allow" : "deny",
                      ...(!d.allow && { permissionDecisionReason: d.reason }),
                    },
                  };
                },
              ],
            },
          ],
        },
      },
    });

    let quota: SDKRateLimitInfo | null = null;
    for await (const m of run) {
      if (m.type === "rate_limit_event") {
        quota = m.rate_limit_info;
        o.onQuota?.(quota);
      }
      if (m.type !== "result") continue;
      const usage: Usage = {
        model: o.model,
        turns: m.num_turns,
        input_tokens: m.usage.input_tokens + m.usage.cache_creation_input_tokens + m.usage.cache_read_input_tokens,
        output_tokens: m.usage.output_tokens,
      };
      if (m.subtype === "success" && !m.is_error) return { output: m.structured_output ?? m.result, usage };
      // Everything recorded so far is already saved, so running out of turns is not a failure.
      if (m.subtype === "error_max_turns" && record) return { output: null, usage };
      if (quota?.status === "rejected") throw new QuotaError(quota.resetsAt ?? null);
      throw new Error(m.subtype === "success" ? m.result : `Claude stopped early: ${m.subtype}`);
    }
    throw new Error("Claude ended without a result.");
  };
