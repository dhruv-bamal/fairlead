// Creates the only two accounts the app will ever accept: you, and the worker on this Mac.
// The Supabase secret key is used once here and is not saved anywhere.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profileSchema } from "@fairlead/core";
import { createClient } from "@supabase/supabase-js";
import { HOME_DIR, readSecret } from "../apps/worker/src/config.ts";
import { ask } from "./ask.ts";
import { saveSecret } from "./keychain.ts";

const supabaseUrl = (await ask("Supabase project URL (https://….supabase.co)")).replace(/\/+$/, "");
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(supabaseUrl)) throw new Error("That does not look like a Supabase project URL.");
const supabaseKey = await ask("Publishable key (sb_publishable_…)");
if (!supabaseKey.startsWith("sb_publishable_")) throw new Error("Use the publishable key here, not the secret one.");
const secretKey = await ask("Secret key (sb_secret_…, hidden while you type)", { hidden: true });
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
