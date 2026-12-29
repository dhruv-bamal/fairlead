import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Reads the linked project's address and keys through your own Supabase sign-in. The secret key stays in memory. */
export function findProject() {
  const { FAIRLEAD_SUPABASE_URL, FAIRLEAD_SUPABASE_KEY, FAIRLEAD_SECRET_KEY } = process.env; // tests only
  if (FAIRLEAD_SUPABASE_URL && FAIRLEAD_SUPABASE_KEY && FAIRLEAD_SECRET_KEY) return { supabaseUrl: FAIRLEAD_SUPABASE_URL, supabaseKey: FAIRLEAD_SUPABASE_KEY, secretKey: FAIRLEAD_SECRET_KEY };
  const root = join(import.meta.dirname, "..");
  const refFile = join(root, "supabase/.temp/project-ref");
  const ref = existsSync(refFile) ? readFileSync(refFile, "utf8").trim() : "";
  if (!/^[a-z0-9]{20}$/.test(ref)) throw new Error("Link the project first: npx supabase link");
  const cli = spawnSync("npx", ["supabase", "projects", "api-keys", `--remote=${ref}`, "--reveal", "-o", "json"], { cwd: root, encoding: "utf8" });
  if (cli.status !== 0) throw new Error("Could not read the project's keys. Run: npx supabase login");
  const listed = JSON.parse(cli.stdout) as { api_key?: string }[] | { keys: { api_key?: string }[] };
  const keys = (Array.isArray(listed) ? listed : listed.keys).map((k) => k.api_key ?? "");
  const supabaseKey = keys.find((k) => k.startsWith("sb_publishable_"));
  const secretKey = keys.find((k) => k.startsWith("sb_secret_"));
  if (!supabaseKey || !secretKey) throw new Error("The project has no publishable and secret key pair. Create them under Settings, API Keys.");
  return { supabaseUrl: `https://${ref}.supabase.co`, supabaseKey, secretKey };
}
