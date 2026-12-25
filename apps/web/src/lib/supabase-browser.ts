import { createBrowserClient } from "@supabase/ssr";
import { SUPABASE_KEY, SUPABASE_URL } from "./env";

/** One shared client, so every live view uses the same connection. */
export const browserDb = () => createBrowserClient(SUPABASE_URL, SUPABASE_KEY);
