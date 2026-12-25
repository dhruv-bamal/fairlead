import { cookies } from "next/headers";
import { LiveRefresh } from "@/components/live-refresh";
import { Sidebar } from "@/components/sidebar";
import { requireOwner } from "@/lib/auth";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const open = (await cookies()).get("sidebar")?.value !== "closed";
  return (
    <div className="flex">
      <Sidebar startOpen={open} />
      <main className="min-w-0 flex-1">{children}</main>
      <LiveRefresh />
    </div>
  );
}
