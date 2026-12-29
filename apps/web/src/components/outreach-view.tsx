"use client";
import Link from "next/link";
import type { Contact, OutreachRow } from "@/lib/data";
import { threadState, type ThreadState } from "@/lib/plan";
import { People, Thread, useAct } from "./messages";
import { Empty, Page } from "./ui";

const GROUPS: [ThreadState, string][] = [["follow_up", "Follow up now"], ["ready", "Ready to send"], ["review", "Drafts to review"], ["waiting", "Waiting for a reply"]];

export function OutreachView({ messages, contacts, now }: { messages: OutreachRow[]; contacts: (Contact & { company: string })[]; now: string }) {
  const [pending, act] = useAct();
  const threads = messages.filter((m) => !m.parent_id).map((m) => [m, ...messages.filter((x) => x.parent_id === m.id)]);
  const groups = Map.groupBy(threads, (t) => threadState(t, now));
  const list = (rows: OutreachRow[][]) => (
    <ul className="space-y-5">{rows.map((t) => (
      <li key={t[0]!.id}><p className="mb-1.5"><Link href={`/jobs?job=${t[0]!.job.id}`} className="underline-offset-2 hover:underline">{t[0]!.job.title}</Link> <span className="text-muted">{t[0]!.job.company}</span></p>
        <Thread messages={t} contacts={contacts.filter((c) => c.company === t[0]!.job.company)} act={act} pending={pending} /></li>
    ))}</ul>
  );
  const done = groups.get("done") ?? [];
  return (
    <Page title="Outreach">
      <div className="mx-auto max-w-3xl space-y-8 p-6">
        {threads.length === 0 ? <Empty title="No messages yet">Open a job and choose “Prepare application”. Drafts appear here for you to review. Fairlead never sends anything.</Empty> : <p className="text-muted">Fairlead never sends anything. Approve a draft, send it from your own account, then mark it as sent. An email sync also finds sent emails by address and subject.</p>}
        {GROUPS.map(([id, title]) => { const rows = groups.get(id); return rows && <section key={id}><h2 className="mb-3 font-semibold">{title} <span className="font-normal text-muted">{rows.length}</span></h2>{list(rows)}</section>; })}
        {done.length > 0 && <details><summary className="font-semibold">Finished <span className="font-normal text-muted">{done.length}</span></summary><div className="mt-3">{list(done)}</div></details>}
        {contacts.length > 0 && <section><h2 className="mb-1 font-semibold">People <span className="font-normal text-muted">{contacts.length}</span></h2><People contacts={contacts} act={act} pending={pending} /></section>}
      </div>
    </Page>
  );
}
