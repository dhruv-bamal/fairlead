import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dossierClaim, mailClaim, repairClaim, strategyClaim, tailorClaim } from "@fairlead/core";
import { beforeAll, describe, expect, it } from "vitest";

// Starts the real Claude program with a token that cannot work, so it costs nothing.
// It checks its options before signing in, so a bad option shows up as a different error.
let claude: typeof import("../src/claude.ts"), match: typeof import("../src/jobs/match.ts"), mail: typeof import("../src/jobs/mail.ts");
beforeAll(async () => {
  process.env.FAIRLEAD_HOME = mkdtempSync(join(tmpdir(), "fairlead-"));
  for (const dir of ["empty", "claude"]) mkdirSync(join(process.env.FAIRLEAD_HOME, dir));
  [claude, match, mail] = await Promise.all([import("../src/claude.ts"), import("../src/jobs/match.ts"), import("../src/jobs/mail.ts")]);
});
describe.concurrent("the real Claude program accepts", () => {
  it.each(["scoring", "resume", "company research", "plan", "rewrite", "email sorting", "reply"])("the %s request", async (name) => {
    const schema = { scoring: match.matchOutput, resume: tailorClaim, "company research": dossierClaim, plan: strategyClaim, rewrite: repairClaim, "email sorting": mailClaim, reply: mail.replyClaim }[name]!;
    const web = name === "company research" ? { searches: 1, fetches: 1 } : undefined;
    const run = claude.makeRunClaude("sk-ant-oat01-invalid")({ model: "sonnet", system: "Test.", prompt: "Test.", maxTurns: 1, schema, ...(web && { web }) });
    await expect(run).rejects.toThrow(/authenticate|OAuth/i);
  }, 60_000);
});
it("reads search results and ignores anything odd", () => {
  const hit = { title: "Ravi Kumar - Acme", url: "https://a.example", snippet: "Founder" };
  expect(claude.searchHits({ results: ["text", { content: [hit, { title: 1 }, null] }, { content: "x" }] })).toEqual([{ title: hit.title, url: hit.url, text: "Founder", summary: "text" }]);
  for (const odd of [null, "x", {}, { results: 3 }]) expect(claude.searchHits(odd)).toEqual([]);
});
