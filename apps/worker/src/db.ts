import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Config } from "./config.ts";

export type Db = SupabaseClient;

/** Signs in as the worker user, whose database role can only call the worker functions. */
export async function connect(c: Pick<Config, "supabaseUrl" | "supabaseKey" | "workerEmail" | "workerPassword">): Promise<Db> {
  const db = createClient(c.supabaseUrl, c.supabaseKey, { auth: { persistSession: false, autoRefreshToken: true } });
  const { error } = await db.auth.signInWithPassword({ email: c.workerEmail, password: c.workerPassword });
  if (error) throw new Error(`Worker sign-in failed: ${error.message}`);
  const role = await call<string>(db, "current_app_role");
  if (role !== "worker") throw new Error("This account is not the provisioned worker.");
  return db;
}

export async function call<T = unknown>(db: Db, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}
