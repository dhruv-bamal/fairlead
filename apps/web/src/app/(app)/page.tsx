import Link from "next/link";
import { SearchPanel } from "@/components/search-panel";
import { Empty, Meter, Page, Score } from "@/components/ui";
import { requireOwner } from "@/lib/auth";
import { getAgent, getAnalytics, getDueSteps, getJobs, getMailState, getOutreach, getRounds } from "@/lib/data";
import { today } from "@/lib/format";
import { dailyPlan, GOALS, progress, type StageEvent } from "@/lib/plan";

export const metadata = { title: "Today" };

export default async function TodayPage() {
  const db = await requireOwner();
  const since = new Date(new Date().getTime() - 90 * 86_400_000).toISOString();
  const now = today();
  const [jobs, agent, messages, steps, rounds, { review }, { data: events }, { week, totals, insights }] = await Promise.all([
    getJobs(),
    getAgent(),
    getOutreach(),
    getDueSteps(now),
    getRounds(),
    getMailState(),
    db.from("application_events").select("to_stage, created_at").eq("kind", "stage").gte("created_at", since).limit(1000),
    getAnalytics(),
  ]);
  // The inbox has its own notice above.
  const insight = insights.find((i) => i.href !== "/inbox");
  const plan = dailyPlan(jobs, now, { steps, messages, rounds });
  const done = progress(jobs.flatMap((j) => j.application.applied_at ?? []), (events ?? []) as StageEvent[], messages.flatMap((m) => (m.purpose === "reply" ? [] : m.sent_at ?? [])), now);
  const goals = [["Applications", done.applications, GOALS.applications], ["Outreach", done.outreach, GOALS.outreach]] as const;
  const date = new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" });

  return (
    <Page title={date}>
      <div className="mx-auto max-w-5xl space-y-6 p-6">
        {agent.profileVersion == null && <p className="rounded-lg border border-line bg-panel p-4">Add your profile first. Search and scoring depend on it. <Link href="/profile" className="text-accent underline">Go to profile</Link></p>}
        {review > 0 && <p className="rounded-lg border border-line bg-panel p-4">{review} {review === 1 ? "email needs" : "emails need"} your review. <Link href="/inbox" className="text-accent underline">Open inbox</Link></p>}
        <section aria-label="Daily goals" className="grid gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3">
          {goals.map(([label, value, goal]) => (
            <div key={label} className="bg-panel p-4"><p className="text-muted">{label}</p><p className="mt-1 mb-2.5 text-xl font-semibold tabular-nums">{value} <span className="text-sm font-normal text-muted">of {goal} today</span></p><Meter value={value} max={goal} label={`${label} today`} /></div>
          ))}
          <div className="bg-panel p-4"><p className="text-muted">Streak</p><p className="mt-1 text-xl font-semibold tabular-nums">{done.streak} <span className="text-sm font-normal text-muted">{done.streak === 1 ? "day" : "days"} in a row</span></p><p className="mt-1.5 text-xs text-muted">Apply or reach out once a day to keep it.</p></div>
        </section>
        <section aria-label="Your numbers" className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 px-1">
          <p className="max-w-[75ch] leading-relaxed"><span className="font-medium">{totals.applied}</span> applied, <span className="font-medium">{totals.answers}</span> {totals.answers === 1 ? "answer" : "answers"}, <span className="font-medium">{totals.interviews}</span> {totals.interviews === 1 ? "interview" : "interviews"} so far. <span className="text-muted">{insight ? insight.text : `${week.applied} applied in the last 7 days.`}</span></p>
          <Link href="/analytics" className="text-accent underline underline-offset-2">See analytics</Link>
        </section>
        <SearchPanel agent={agent} />
        {plan.length === 0 ? (
          <Empty title="Nothing to do yet">Search for jobs, then shortlist the ones worth applying to.</Empty>
        ) : (
          plan.map((group) => (
            <section key={group.title}>
              <h2 className="mb-2 font-semibold">{group.title}</h2>
              <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
                {group.tasks.map(({ job, label, late, key, href }) => (
                  <li key={key ?? job.id}>
                    <Link href={href ?? `/jobs?job=${job.id}`} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 hover:bg-raised">
                      <Score value={job.match?.score} />
                      <span className="truncate"><span className="font-medium">{job.title}</span> <span className="text-muted">{job.company.name}</span></span>
                      <span className={late ? "text-xs text-bad" : "text-xs text-muted"}>{late && "Overdue: "}{label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </Page>
  );
}
