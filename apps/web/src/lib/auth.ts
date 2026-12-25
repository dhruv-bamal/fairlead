import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createServerClient } from "@supabase/ssr";
import { SUPABASE_KEY, SUPABASE_URL } from "./env";

export async function serverDb() {
  const store = await cookies();
  return createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (items) => {
        try {
          for (const { name, value, options } of items) store.set(name, value, options);
        } catch {
          // Pages cannot set cookies; proxy.ts refreshes the session instead.
        }
      },
    },
  });
}

/** Every page, action and route calls this. The database confirms the role, and its rules apply regardless. */
export const requireOwner = cache(async () => {
  const db = await serverDb();
  const { data } = await db.auth.getClaims();
  if (!data?.claims) redirect("/login");
  const { data: role } = await db.rpc("current_app_role");
  if (role !== "owner") redirect("/login");
  return db;
});
