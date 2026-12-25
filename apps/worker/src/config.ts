import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export const VERSION = "0.1.0";
export const HOME_DIR = process.env.FAIRLEAD_HOME ?? join(homedir(), "Library", "Application Support", "Fairlead");
export const SECRETS = ["worker-password", "signing-key", "claude-token", "gmail"] as const;
export type SecretName = (typeof SECRETS)[number];

/** Secrets live in the macOS Keychain. Environment variables are for tests and CI only. */
export function readSecret(name: SecretName): string | null {
  const fromEnv = process.env[`FAIRLEAD_${name.replace("-", "_").toUpperCase()}`];
  if (fromEnv) return fromEnv;
  if (process.platform !== "darwin") return null;
  try {
    return execFileSync("/usr/bin/security", ["find-generic-password", "-s", "fairlead", "-a", name, "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

const settings = z.object({
  supabaseUrl: z.url(),
  supabaseKey: z.string().min(20),
  workerEmail: z.email(),
  /** Only used for the link in the daily reminder. */
  siteUrl: z.url({ protocol: /^https$/ }).optional(),
});

/** The app's address, for links in reminders. Missing is fine. */
export function siteUrl(): string | undefined {
  try {
    return settings.shape.siteUrl.parse(JSON.parse(readFileSync(join(HOME_DIR, "config.json"), "utf8")).siteUrl);
  } catch {
    return undefined;
  }
}

export function loadConfig() {
  mkdirSync(join(HOME_DIR, "empty"), { recursive: true, mode: 0o700 });
  mkdirSync(join(HOME_DIR, "claude"), { recursive: true, mode: 0o700 });
  const file = process.env.FAIRLEAD_SUPABASE_URL
    ? { supabaseUrl: process.env.FAIRLEAD_SUPABASE_URL, supabaseKey: process.env.FAIRLEAD_SUPABASE_KEY, workerEmail: process.env.FAIRLEAD_WORKER_EMAIL }
    : JSON.parse(readFileSync(join(HOME_DIR, "config.json"), "utf8"));
  const need = (name: SecretName) => {
    const value = readSecret(name);
    if (!value) throw new Error(`Missing "${name}" in the Keychain. Run: npm run setup:worker`);
    return value;
  };
  return { ...settings.parse(file), workerPassword: need("worker-password"), signingKey: need("signing-key"), claudeToken: readSecret("claude-token") };
}
export type Config = ReturnType<typeof loadConfig>;
