// Creates the only two accounts the app will ever accept: you, and the worker on this Mac.
// The Supabase secret key is used once here and is not saved anywhere.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profileSchema } from "@fairlead/core";
import { createClient } from "@supabase/supabase-js";
import { HOME_DIR, readSecret } from "../apps/worker/src/config.ts";
import { ask } from "./ask.ts";
import { saveSecret } from "./keychain.ts";

/** Reads the linked project's address and keys through your own Supabase sign-in. The secret key stays in memory. */
function findProject() {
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

const { supabaseUrl, supabaseKey, secretKey } = findProject();
console.log(`Supabase project: ${supabaseUrl}\n`);
const email = await ask("Your sign-in email");
const password = await ask("Choose a password, at least 12 characters (hidden)", { hidden: true });
if (password.length < 12) throw new Error("Use at least 12 characters.");
if ((await ask("Type it again (hidden)", { hidden: true })) !== password) throw new Error("The passwords do not match.");

const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: page, error } = await admin.auth.admin.listUsers({ perPage: 200 });
if (error) throw new Error(`Supabase refused the secret key: ${error.message}`);
const workerEmail = "worker@fairlead.internal";
if (email === workerEmail) throw new Error("Use your own email.");

async function account(address: string, secret: string, role: "owner" | "worker") {
  const existing = page.users.find((u) => u.email?.toLowerCase() === address.toLowerCase());
  const res = existing
    ? await admin.auth.admin.updateUserById(existing.id, { password: secret })
    : await admin.auth.admin.createUser({ email: address, password: secret, email_confirm: true });
  if (res.error) throw new Error(res.error.message);
  const { error: denied } = await admin.rpc("provision_principal", { p_user: res.data.user.id, p_role: role });
  if (denied) throw new Error(`Apply the database migrations first: ${denied.message}`);
}
const workerPassword = randomBytes(32).toString("base64url");
await account(email, password, "owner");
await account(workerEmail, workerPassword, "worker");
saveSecret("worker-password", workerPassword);
if (!readSecret("signing-key")) saveSecret("signing-key", randomBytes(32).toString("hex"));
mkdirSync(HOME_DIR, { recursive: true, mode: 0o700 });
writeFileSync(join(HOME_DIR, "config.json"), JSON.stringify({ supabaseUrl, supabaseKey, workerEmail }, null, 2), { mode: 0o600 });
// private/ is ignored by git, so your details never reach the public repository.
const profileFile = join(import.meta.dirname, "../private/profile.json");
if (existsSync(profileFile)) {
  const { error: failed } = await admin.from("profile").upsert({ id: true, data: profileSchema.parse(JSON.parse(readFileSync(profileFile, "utf8"))) }, { ignoreDuplicates: true });
  console.log(failed ? `Your profile was not imported: ${failed.message}` : "Your profile was imported. Review it on the Profile page.");
}
console.log("\nDone. Your account and the worker account are ready.");
process.exit(0);
