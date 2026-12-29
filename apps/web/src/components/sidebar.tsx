"use client";
import clsx from "clsx";
import { Briefcase, CalendarDays, ChartNoAxesColumn, FileText, House, Inbox, LogOut, Moon, PanelLeft, Send, Settings, SquareKanban, Sun, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { useState } from "react";
import { signOut } from "@/lib/actions";
import { Mark } from "./mark";

const LINKS = [
  ["/", "Today", House],
  ["/jobs", "Jobs", Briefcase],
  ["/board", "Board", SquareKanban],
  ["/inbox", "Inbox", Inbox],
  ["/outreach", "Outreach", Send],
  ["/interviews", "Interviews", CalendarDays],
  ["/analytics", "Analytics", ChartNoAxesColumn],
  ["/resumes", "Resumes", FileText],
  ["/profile", "Profile", UserRound],
  ["/settings", "Settings", Settings],
] as const;

export function Sidebar({ startOpen, review }: { startOpen: boolean; review: number }) {
  const [open, setOpen] = useState(startOpen);
  const path = usePathname();
  const { resolvedTheme, setTheme } = useTheme();
  const toggle = () => {
    document.cookie = `sidebar=${open ? "closed" : "open"};path=/;max-age=31536000;samesite=lax`;
    setOpen(!open);
  };
  const row = "flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left transition-colors";
  return (
    <aside className={clsx("sticky top-0 flex h-dvh shrink-0 flex-col border-r border-line p-2 transition-[width]", open ? "w-52" : "w-13")}>
      <div className="mb-3 flex h-9 items-center justify-between">
        {open && <span className="flex items-center gap-2 pl-1.5 font-semibold"><Mark /> Fairlead</span>}
        <button type="button" onClick={toggle} aria-expanded={open} aria-label={open ? "Collapse sidebar" : "Expand sidebar"} className="grid size-9 place-items-center rounded-md text-muted hover:bg-raised hover:text-ink"><PanelLeft size={16} /></button>
      </div>
      <nav aria-label="Main" className="space-y-0.5">
        {LINKS.map(([href, label, Icon]) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return <Link key={href} href={href} aria-current={active ? "page" : undefined} title={open ? undefined : label} className={clsx(row, active ? "bg-raised font-medium" : "text-muted hover:bg-raised hover:text-ink")}><Icon size={16} className="shrink-0" aria-hidden /><span className={open ? "" : "sr-only"}>{label}</span>{href === "/inbox" && review > 0 && <span className={clsx("text-xs tabular-nums", open ? "ml-auto" : "sr-only")}>{review}<span className="sr-only"> to review</span></span>}</Link>;
        })}
      </nav>
      <div className="mt-auto space-y-0.5 text-muted">
        <button type="button" className={clsx(row, "hover:bg-raised hover:text-ink")} onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")} title="Switch theme"><Moon size={16} className="shrink-0 dark:hidden" aria-hidden /><Sun size={16} className="hidden shrink-0 dark:block" aria-hidden /><span className={open ? "" : "sr-only"}>Switch theme</span></button>
        <button type="button" className={clsx(row, "hover:bg-raised hover:text-ink")} onClick={() => signOut()} title="Sign out"><LogOut size={16} className="shrink-0" aria-hidden /><span className={open ? "" : "sr-only"}>Sign out</span></button>
      </div>
    </aside>
  );
}
