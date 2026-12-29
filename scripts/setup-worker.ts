// Signs Claude in for the worker, then installs the worker so it starts when you log in.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { HOME_DIR, readSecret } from "../apps/worker/src/config.ts";
import { ask } from "./ask.ts";
import { saveSecret } from "./keychain.ts";

const LABEL = "app.fairlead.worker";
const root = join(import.meta.dirname, "..");
if (!existsSync(join(HOME_DIR, "config.json"))) throw new Error("Run npm run setup:accounts first.");

if (!readSecret("claude-token") || process.argv.includes("--new-token")) {
  const sdk = createRequire(join(root, "apps/worker/package.json")).resolve("@anthropic-ai/claude-agent-sdk");
  const claude = join(sdk, "../..", `claude-agent-sdk-${process.platform}-${process.arch}`, "claude");
  console.log("Claude will open your browser. Sign in with your Pro account, then copy the token it prints.\n");
  spawnSync(claude, ["setup-token"], { stdio: "inherit" });
  const token = await ask("\nPaste the token, then press Return (nothing appears as you paste)", { hidden: true });
  if (!token.startsWith("sk-ant-oat")) throw new Error("That is not a subscription token. It should start with sk-ant-oat.");
  saveSecret("claude-token", token);
}

// Stop a running worker before replacing its files. launchctl returns early, so wait until it has really gone.
const domain = `gui/${process.getuid!()}`;
const loaded = () => spawnSync("launchctl", ["print", `${domain}/${LABEL}`], { stdio: "ignore" }).status === 0;
spawnSync("launchctl", ["bootout", `${domain}/${LABEL}`], { stdio: "ignore" });
for (let i = 0; loaded(); i++) {
  if (i === 60) throw new Error("The old worker did not stop within 30 seconds. Restart the Mac and run this again.");
  await new Promise((done) => setTimeout(done, 500));
}

// Runs from its own copy, so editing or moving the source folder never changes the running worker.
const app = join(HOME_DIR, "app");
rmSync(app, { recursive: true, force: true });
mkdirSync(app, { recursive: true, mode: 0o700 });
const archive = execFileSync("git", ["archive", "HEAD"], { cwd: root, maxBuffer: 200_000_000 });
execFileSync("tar", ["-x", "-C", app], { input: archive });
const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { cwd: app, stdio: "inherit" });
run("npm", ["ci", "--omit=dev", "--no-audit", "--no-fund", "-w", "@fairlead/worker", "-w", "@fairlead/core"]);

const node = ["/opt/homebrew/bin/node", "/usr/local/bin/node"].find(existsSync) ?? process.execPath;
const logs = join(homedir(), "Library", "Logs", "Fairlead");
mkdirSync(logs, { recursive: true });
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const plist = join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
mkdirSync(join(plist, ".."), { recursive: true });
writeFileSync(plist, readFileSync(join(root, "scripts/worker.plist"), "utf8").replaceAll("{{NODE}}", xml(node)).replaceAll("{{APP}}", xml(app)).replaceAll("{{LOGS}}", xml(logs)).replaceAll("{{LABEL}}", LABEL));
execFileSync("launchctl", ["bootstrap", domain, plist], { stdio: "inherit" });
console.log(`\nThe worker is running and will start when you log in. Logs: ${logs}/worker.log`);
process.exit(0);
