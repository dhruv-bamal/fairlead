import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Config } from "./config.ts";

export type Db = SupabaseClient;

const signIns = new WeakMap<Db, () => Promise<unknown>>();
const RETRY_MS = 30_000;

/** Signs in as the worker user, whose database role can only call the worker functions. */
export async function connect(c: Pick<Config, "supabaseUrl" | "supabaseKey" | "workerEmail" | "workerPassword">): Promise<Db> {
  const db = createClient(c.supabaseUrl, c.supabaseKey, { auth: { persistSession: false, autoRefreshToken: true } });
  const signIn = () => db.auth.signInWithPassword({ email: c.workerEmail, password: c.workerPassword });
  const { error } = await signIn();
  if (error) throw new Error(`Worker sign-in failed: ${error.message}`);
  const role = await call<string>(db, "current_app_role");
  if (role !== "worker") throw new Error("This account is not the provisioned worker.");
  let last = 0;
  let current: Promise<unknown> = Promise.resolve();
  signIns.set(db, () => {
    if (Date.now() - last > RETRY_MS) { last = Date.now(); current = signIn(); }
    return current;
  });
  return db;
}

export async function call<T = unknown>(db: Db, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  let { data, error } = await db.rpc(fn, args);
  // A sign-in that ran out while the Mac slept makes the library call as a stranger. The function never ran, so asking again is safe.
  const signIn = signIns.get(db);
  if (error?.message.startsWith("permission denied for function") && signIn) {
    await signIn();
    ({ data, error } = await db.rpc(fn, args));
  }
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}
