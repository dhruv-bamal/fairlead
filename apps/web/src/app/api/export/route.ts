import { stageLabel } from "@fairlead/core";
import { requireOwner } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { getJobs } from "@/lib/data";
import { pay, today } from "@/lib/format";

const TABLES = ["profile", "companies", "company_boards", "opportunities", "opportunity_sources", "matches", "resumes", "applications", "application_events", "contacts", "strategies", "interviews", "preparations", "documents", "application_tasks", "outreach", "emails", "mail_state", "agent_jobs", "agent_events"];
const PAGE = 1000;

export async function GET(request: Request) {
  const db = await requireOwner();
  const format = new URL(request.url).searchParams.get("format") === "csv" ? "csv" : "json";
  let body: string;
  if (format === "csv") {
    body = toCsv((await getJobs()).map((j) => ({
      company: j.company.name, title: j.title, stage: stageLabel(j.application.stage), match: j.match?.score ?? null, vacancy: j.vacancy,
      location: j.location, type: j.employment_type, pay: pay(j), ppo: j.ppo, posted: j.posted_on, deadline: j.deadline_on, found: j.discovered_at,
      applied: j.application.applied_at, next_action: j.application.next_action, due: j.application.next_action_due, notes: j.application.notes, link: j.apply_url,
    })));
  } else {
    const tables: Record<string, unknown[]> = {};
    for (const t of TABLES) {
      const rows: unknown[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db.from(t).select("*").range(from, from + PAGE - 1);
        if (error) return new Response("The export failed. Try again.", { status: 500 });
        rows.push(...data);
        if (data.length < PAGE) break;
      }
      tables[t] = rows;
    }
    body = JSON.stringify({ app: "fairlead", schema: 1, exported_at: new Date().toISOString(), tables });
  }
  return new Response(body, {
    headers: {
      "content-type": format === "csv" ? "text/csv; charset=utf-8" : "application/json",
      "content-disposition": `attachment; filename="fairlead-${today()}.${format}"`,
      "cache-control": "no-store",
    },
  });
}
