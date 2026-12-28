"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { browserDb } from "@/lib/supabase-browser";

/** Reloads page data shortly after the database changes, so results from the Mac appear on their own. */
export function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    const db = browserDb();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), 400);
    };
    const channel = db.channel("page-data");
    for (const table of ["agent_jobs", "opportunities", "matches", "applications", "resumes", "contacts", "strategies", "application_tasks", "outreach", "emails", "mail_state", "interviews", "preparations", "documents"]) channel.on("postgres_changes", { event: "*", schema: "public", table }, soon);
    channel.subscribe();
    return () => {
      clearTimeout(timer);
      void db.removeChannel(channel);
    };
  }, [router]);
  return null;
}
