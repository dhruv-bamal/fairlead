import { Suspense } from "react";
import { JobsView } from "@/components/jobs-view";
import { Page } from "@/components/ui";
import { getAgent, getJobs } from "@/lib/data";

export const metadata = { title: "Jobs" };

export default async function JobsPage() {
  const [jobs, agent] = await Promise.all([getJobs(), getAgent()]);
  return <Page title="Jobs"><Suspense><JobsView jobs={jobs} profileVersion={agent.profileVersion} /></Suspense></Page>;
}
