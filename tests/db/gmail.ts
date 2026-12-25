import type { Mail } from "@fairlead/core";
import type { Gmail, NewMessage } from "../../apps/worker/src/gmail.ts";

/** A mailbox that exists only in memory. It has the same methods as the real one. */
export const fakeGmail = (box: { inbox: Mail[]; sent?: Mail[]; can?: Gmail["can"]; address?: string }) => {
  const drafts: NewMessage[] = [], reminders: { subject: string; body: string }[] = [], read: string[] = [], queries: string[] = [];
  const find = (id: string) => [...box.inbox, ...(box.sent ?? [])].find((m) => m.id === id)!;
  const gmail: Gmail = {
    can: box.can ?? { draft: true, remind: true }, address: async () => box.address ?? "asha@mail.test",
    search: async (q) => { queries.push(q); return (q.startsWith("in:sent") ? (box.sent ?? []) : box.inbox).map((m) => m.id); },
    header: async (id) => { const { text: _t, ...h } = find(id); return { ...h, message_id: `<${id}@mail.test>` }; },
    read: async (id) => { read.push(id); return find(id); },
    createDraft: async (m) => void drafts.push(m), remind: async (m) => void reminders.push(m),
  };
  return { gmail, drafts, reminders, read, queries };
};
