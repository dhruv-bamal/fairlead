import { performance } from "@fairlead/core";
import { AnalyticsView } from "@/components/analytics-view";
import { getAnalytics, getRounds } from "@/lib/data";

export const metadata = { title: "Analytics" };

export default async function AnalyticsPage() {
  const [analytics, rounds] = await Promise.all([getAnalytics(), getRounds()]);
  return <AnalyticsView a={analytics} rounds={performance(rounds.filter((r) => r.status === "done"))} />;
}
