import { cookies } from "next/headers";
import { GmailProvider } from "@/components/gmail";
import { LiveRefresh } from "@/components/live-refresh";
import { Sidebar } from "@/components/sidebar";
import { getMailState } from "@/lib/data";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { state, review } = await getMailState();
  const open = (await cookies()).get("sidebar")?.value !== "closed";
  return (
    <div className="flex">
      <Sidebar startOpen={open} review={review} />
      <main className="min-w-0 flex-1"><GmailProvider state={state}>{children}</GmailProvider></main>
      <LiveRefresh />
    </div>
  );
}
