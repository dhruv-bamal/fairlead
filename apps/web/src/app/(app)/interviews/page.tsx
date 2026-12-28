import { InterviewsView } from "@/components/interviews-view";
import { getAgent, getJobs, getRounds } from "@/lib/data";
import { today } from "@/lib/format";

export const metadata = { title: "Interviews" };

export default async function InterviewsPage({ searchParams }: { searchParams: Promise<{ round?: string }> }) {
  const [rounds, jobs, agent, { round }] = await Promise.all([getRounds(), getJobs(), getAgent(), searchParams]);
  const choices = jobs.map((j) => ({ id: j.application.id, label: `${j.company.name}, ${j.title}` })).sort((a, b) => a.label.localeCompare(b.label));
  return <InterviewsView rounds={rounds} jobs={choices} now={today()} profileVersion={agent.profileVersion} selected={round ?? null} />;
}
