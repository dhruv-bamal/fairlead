import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

// Starts the real Claude program with a token that cannot work, so it costs nothing.
// It checks its options before signing in, so a bad option shows up as a different error.
it("the real Claude program accepts the scoring request", async () => {
  process.env.FAIRLEAD_HOME = mkdtempSync(join(tmpdir(), "fairlead-"));
  for (const dir of ["empty", "claude"]) mkdirSync(join(process.env.FAIRLEAD_HOME, dir));
  const { makeRunClaude, MODELS } = await import("../src/claude.ts");
  const { matchOutput } = await import("../src/jobs/match.ts");
  const run = makeRunClaude("sk-ant-oat01-invalid")({ model: MODELS.match, system: "Test.", prompt: "Test.", maxTurns: 1, schema: matchOutput });
  await expect(run).rejects.toThrow(/authenticate|OAuth/i);
}, 60_000);
