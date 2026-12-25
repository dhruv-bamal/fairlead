import { Suspense } from "react";
import { BoardView } from "@/components/board-view";
import { Page } from "@/components/ui";
import { getAgent, getJobs } from "@/lib/data";

export const metadata = { title: "Board" };

export default async function BoardPage() {
  const [jobs, agent] = await Promise.all([getJobs(), getAgent()]);
  return <Page title="Board"><Suspense><BoardView jobs={jobs} profileVersion={agent.profileVersion} /></Suspense></Page>;
}
