import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const status = JSON.parse(execFileSync("npx", ["supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
export const url: string = status.API_URL;
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) throw new Error("Database tests only run against a local Supabase.");
export const publishable: string = status.PUBLISHABLE_KEY ?? status.ANON_KEY;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
export const admin = createClient(url, status.SECRET_KEY ?? status.SERVICE_ROLE_KEY, options);
export const anon = createClient(url, publishable, options);
export const SIGNING_KEY = "test-only-signing-key-0123456789abcdef";

/** Creates (or resets the password of) a throwaway local user and signs in as them. */
export async function signIn(label: string, role?: "owner" | "worker"): Promise<SupabaseClient> {
  const email = `${label}@fairlead.test`;
  const password = randomBytes(18).toString("base64url");
  const { data: page } = await admin.auth.admin.listUsers({ perPage: 200 });
  let id = page.users.find((u) => u.email === email)?.id;
  if (id) await admin.auth.admin.updateUserById(id, { password });
  else {
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    id = data.user.id;
  }
  if (role) {
    const { error } = await admin.rpc("provision_principal", { p_user: id, p_role: role });
    if (error) throw error;
  }
  const client = createClient(url, publishable, options);
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return client;
}

export async function clean() {
  const never = "00000000-0000-0000-0000-000000000000";
  // Deleting a document writes to the history, and rounds and emails point at each other.
  await admin.from("documents").delete().neq("id", never);
  await admin.from("application_events").delete().gt("id", 0);
  await admin.from("emails").update({ interview_id: null }).neq("id", never);
  await admin.from("mail_state").update({ connected: false, address: null, synced_to: null, error: null, can_draft: false, can_remind: false, daily_check: true, reminders: true, last_reminder_at: null }).eq("id", true);
  for (const t of ["outreach", "preparations", "application_tasks", "interviews", "emails", "strategies", "contacts", "applications", "resumes", "opportunities", "companies", "agent_jobs"]) {
    const { error } = await admin.from(t).delete().neq("id", never);
    if (error) throw error;
  }
}
