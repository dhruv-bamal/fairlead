"use client";
import { BLANK, CONTACT_KINDS, NOTE_LIMIT, PURPOSES, type Purpose } from "@fairlead/core";
import clsx from "clsx";
import { Copy, ExternalLink, Mail, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { addContact, addMessage, removeContact, requestJob, updateMessage, type Result } from "@/lib/actions";
import type { Contact, Message } from "@/lib/data";
import { dayLabel, stamp, today } from "@/lib/format";
import { useGmail } from "./gmail";
import { Button, Status, submits, Tag } from "./ui";

export type Act = (run: () => Promise<Result>, done?: string) => void;
/** Runs one change, reports the result, then loads the new state before the buttons work again. */
export function useAct(reload?: () => Promise<void>): [boolean, Act] {
  const [pending, start] = useTransition();
  return [pending, (run, done) => start(async () => {
    const r = await run();
    if (!r.ok) toast.error(r.message);
    else {
      if (done) toast.success(done);
      await reload?.();
    }
  })];
}

const STATE = { draft: "Draft", approved: "Ready to send", sent: "Sent", replied: "Replied", no_reply: "No reply", dismissed: "Dismissed" } as const;
const TONE = { draft: "", approved: "text-accent", sent: "", replied: "text-good", no_reply: "text-muted", dismissed: "text-muted" } as const;
const external = "inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 whitespace-nowrap hover:bg-raised";
const Out = ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">{children}</a>;

/** A first message with its follow-ups. */
export function Thread({ messages, contacts, act, pending }: { messages: Message[]; contacts: Contact[]; act: Act; pending: boolean }) {
  const first = messages.find((m) => !m.parent_id);
  if (!first) return null;
  const open = ["sent", "no_reply"].includes(first.status);
  return (
    <div className="space-y-2">
      <Card message={first} contacts={contacts} act={act} pending={pending} />
      {messages.filter((m) => m.parent_id).map((m) => (
        <div key={m.id} className="border-l border-line pl-3">
          {open || m.status !== "draft" ? <Card message={m} contacts={contacts} act={act} pending={pending} canSend={open} /> : (
            <details className="text-xs"><summary className="text-muted">Follow-up, {m.wait_days ?? 5} days after you send this</summary><div className="mt-2"><Card message={m} contacts={contacts} act={act} pending={pending} canSend={false} /></div></details>
          )}
        </div>
      ))}
    </div>
  );
}

function Card({ message: m, contacts, act, pending, canSend = true }: { message: Message; contacts: Contact[]; act: Act; pending: boolean; canSend?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [checked, setChecked] = useState(false);
  const label = m.parent_id ? "Follow-up" : PURPOSES[m.purpose].label;
  const set = (change: Parameters<typeof updateMessage>[1], done?: string) => act(() => updateMessage(m.id, change), done);
  const text = [m.subject, m.body].join("\n");
  const blank = text.match(BLANK)?.[0];
  const over = m.purpose === "linkedin_note" ? m.body.length - NOTE_LIMIT : 0;
  const late = !!m.due_on && m.due_on <= today() && ["draft", "approved"].includes(m.status);
  const { contact } = m;
  const gmail = useGmail();

  return (
    <article aria-label={`${label}${contact ? ` to ${contact.name}` : ""}`} className="rounded-lg border border-line bg-panel p-3.5">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <p><span className="font-medium">{label}</span>{contact ? <> to {contact.name}{contact.title && <span className="text-muted">, {contact.title}</span>}</> : <span className="text-muted">, no person chosen</span>}</p>
        <Tag className={TONE[m.status]}>{STATE[m.status]}</Tag>
      </header>
      {editing ? (
        <form className="mt-3 space-y-3" onSubmit={submits((f) => act(async () => {
          const contact_id = String(f.get("contact")) || null;
          const person = contacts.find((c) => c.id === contact_id);
          const body = String(f.get("body"));
          const r = await updateMessage(m.id, { body: person ? body.replaceAll("[name]", person.name.split(" ")[0]!) : body, subject: String(f.get("subject") ?? ""), contact_id });
          if (r.ok) setEditing(false);
          return r;
        }, "Saved. Approve it again before you send it."))}>
          <label className="block space-y-1.5"><span className="text-muted">To</span><ContactSelect contacts={contacts} current={contact} /></label>
          {m.channel === "email" && <label className="block space-y-1.5"><span className="text-muted">Subject</span><input name="subject" defaultValue={m.subject} maxLength={200} className="field" /></label>}
          <Words defaultValue={m.body} limit={m.purpose === "linkedin_note" ? NOTE_LIMIT : null} />
          <div className="flex gap-2"><Button type="submit" tone="primary" disabled={pending}>Save</Button><Button onClick={() => setEditing(false)}>Cancel</Button></div>
        </form>
      ) : (
        <div className="mt-2.5">
          {m.channel === "email" && m.subject && <p className="mb-2 text-muted">Subject: <span className="text-ink">{m.subject}</span></p>}
          <p className="leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p>
        </div>
      )}

      {!editing && ["draft", "approved"].includes(m.status) && (
        <>
          {m.flags.length > 0 && (
            <div className="mt-3 text-xs"><p className="font-medium text-warn">These lines could not be checked against your profile or the research:</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">{m.flags.map((f) => <li key={f.line + f.reason}>“{f.line}” <span className="text-muted">{f.reason}.</span></li>)}</ul>
              {m.status === "draft" && <label className="mt-2 flex items-center gap-2"><input type="checkbox" className="accent-(--accent)" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I checked them and they are true</label>}
            </div>
          )}
          {blank && <p className="mt-3 text-xs text-warn">{blank === "[name]" ? "Edit the message and choose a person, or write your own greeting." : `Edit the message to fill in ${blank}.`}</p>}
          {over > 0 && <p className="mt-3 text-xs text-warn">{over} characters over LinkedIn’s limit of {NOTE_LIMIT} for free accounts.</p>}
          {m.due_on && <p className={clsx("mt-3 text-xs", late ? "text-bad" : "text-muted")}>Send on {dayLabel(m.due_on)} if there is no reply.</p>}
        </>
      )}

      {!editing && (
        <footer className="mt-3.5 flex flex-wrap items-center gap-2">
          {m.status === "draft" && <Button tone="primary" disabled={pending || !!blank || (m.flags.length > 0 && !checked)} onClick={() => set({ status: "approved" })}>Approve</Button>}
          {m.status === "approved" && (
            <>
              <Button onClick={() => void navigator.clipboard.writeText(m.body).then(() => toast.success("Copied"), () => toast.error("The message could not be copied. Select the text instead."))}><Copy size={13} aria-hidden /> Copy</Button>
              {m.channel === "email" && contact?.email && gmail?.connected && gmail.can_draft && <Button disabled={pending || m.copying.busy || !!m.gmail_draft_at} onClick={() => act(() => requestJob({ kind: "gmail_draft", params: { message_id: m.id } }))}>{m.gmail_draft_at ? "In your Gmail drafts" : m.copying.busy ? "Saving on your Mac…" : "Save to Gmail drafts"}</Button>}
              {m.channel === "email" && contact?.email && <a className={external} href={`mailto:${encodeURIComponent(contact.email).replace("%40", "@")}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body.replace(/\n/g, "\r\n"))}`}><Mail size={13} aria-hidden /> Open in email</a>}
              {contact?.profile_url && <a className={external} href={contact.profile_url} target="_blank" rel="noreferrer noopener">Open profile <ExternalLink size={13} aria-hidden /></a>}
              <Button tone="primary" disabled={pending || !canSend} title={canSend ? undefined : "Send the first message first"} onClick={() => set({ status: "sent" }, "Marked as sent")}>I sent it</Button>
            </>
          )}
          {["draft", "approved"].includes(m.status) && <><Button tone="ghost" onClick={() => setEditing(true)}>Edit</Button><Button tone="ghost" disabled={pending} onClick={() => set({ status: "dismissed" }, "Removed")}>Remove</Button></>}
          {m.status === "sent" && <><Button disabled={pending} onClick={() => set({ status: "replied" })}>They replied</Button><Button disabled={pending} onClick={() => set({ status: "no_reply" })}>No reply</Button><Button tone="ghost" disabled={pending} onClick={() => set({ status: "approved" })}>I did not send it</Button></>}
          {(m.status === "replied" || m.status === "no_reply") && <Button tone="ghost" disabled={pending} onClick={() => set({ status: "sent" })}>Undo</Button>}
          {m.sent_at && <span className="text-xs text-muted">Sent {stamp(m.sent_at)}{m.replied_at && `, replied ${stamp(m.replied_at)}`}</span>}
        </footer>
      )}
      {m.status === "approved" && m.copying.error && !m.gmail_draft_at && <p role="alert" className="mt-2.5 text-xs text-bad">Not saved to Gmail: {m.copying.error}</p>}
      {m.status === "approved" && m.channel === "email" && !contact?.email && <p className="mt-2.5 text-xs text-muted">No public address was found{contact ? ` for ${contact.name}` : ""}. Send it from your own mail once you have one.</p>}
      {m.status === "approved" && m.purpose === "linkedin_note" && <p className="mt-2.5 text-xs text-muted">Free LinkedIn accounts can add a note to only a few invitations a month.</p>}
    </article>
  );
}

function ContactSelect({ contacts, current }: { contacts: Contact[]; current: Contact | null }) {
  const people = current && !contacts.some((c) => c.id === current.id) ? [current, ...contacts] : contacts;
  return <select name="contact" defaultValue={current?.id ?? ""} className="field"><option value="">No person chosen</option>{people.map((c) => <option key={c.id} value={c.id}>{c.name}, {c.title || CONTACT_KINDS[c.kind]}</option>)}</select>;
}

function Words({ defaultValue = "", limit }: { defaultValue?: string; limit: number | null }) {
  const [length, setLength] = useState(defaultValue.length);
  return (
    <label className="block space-y-1.5"><span className="flex justify-between text-muted">Message {limit && <span className={clsx("text-xs tabular-nums", length > limit && "text-warn")}>{length} of {limit}</span>}</span>
      <textarea name="body" required maxLength={5000} rows={limit ? 4 : 9} defaultValue={defaultValue} onChange={(e) => setLength(e.target.value.length)} className="field resize-y leading-relaxed" /></label>
  );
}

export function NewMessage({ application, contacts, act, pending }: { application: string; contacts: Contact[]; act: Act; pending: boolean }) {
  const [open, setOpen] = useState(false);
  const [purpose, setPurpose] = useState<Exclude<Purpose, "follow_up" | "reply">>("cold_email");
  if (!open) return <Button onClick={() => setOpen(true)}>Write a message</Button>;
  return (
    <form className="space-y-3 rounded-lg border border-line p-3.5" onSubmit={submits((f) => act(async () => {
      const r = await addMessage({ application_id: application, purpose, contact_id: String(f.get("contact")) || null, subject: String(f.get("subject") ?? ""), body: String(f.get("body")) });
      if (r.ok) setOpen(false);
      return r;
    }, "Draft saved"))}>
      <label className="block space-y-1.5"><span className="text-muted">Type</span><select value={purpose} onChange={(e) => setPurpose(e.target.value as typeof purpose)} className="field">{Object.entries(PURPOSES).filter(([id]) => id !== "follow_up" && id !== "reply").map(([id, p]) => <option key={id} value={id}>{p.label}</option>)}</select></label>
      <label className="block space-y-1.5"><span className="text-muted">To</span><ContactSelect contacts={contacts} current={null} /></label>
      {PURPOSES[purpose].channel === "email" && <label className="block space-y-1.5"><span className="text-muted">Subject</span><input name="subject" maxLength={200} className="field" /></label>}
      <Words limit={purpose === "linkedin_note" ? NOTE_LIMIT : null} />
      <div className="flex gap-2"><Button type="submit" tone="primary" disabled={pending}>Save draft</Button><Button onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}

export function People({ contacts, act, pending }: { contacts: (Contact & { company?: string })[]; act: Act; pending: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {contacts.map((c) => (
        <li key={c.id} className="flex items-start justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <p><span className="font-medium">{c.name}</span> <span className="text-muted">{[c.title || CONTACT_KINDS[c.kind], c.company].filter(Boolean).join(", ")}</span></p>
            <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
              {c.profile_url && <Out href={c.profile_url}>Profile</Out>}
              {c.email && <span className="[overflow-wrap:anywhere] text-ink">{c.email}</span>}
              {c.source_url && c.source_url !== c.profile_url && <Out href={c.source_url}>Source</Out>}
              {!c.status && <span>Added by you</span>}
            </p>
          </div>
          <span className="flex items-center gap-2">{c.status && <Status value={c.status} title={c.status === "verified" ? "Named on a page that was opened and checked" : "Seen in search results only. Confirm before you write"} />}
            <button type="button" aria-label={`Remove ${c.name}`} disabled={pending} onClick={() => act(() => removeContact(c.id), "Removed")} className="rounded-md p-1 text-muted hover:bg-raised hover:text-ink"><Trash2 size={13} /></button></span>
        </li>
      ))}
    </ul>
  );
}

export function NewContact({ company, act, pending }: { company: string; act: Act; pending: boolean }) {
  const [open, setOpen] = useState(false);
  if (!open) return <Button onClick={() => setOpen(true)}>Add a person</Button>;
  return (
    <form className="mt-2 grid gap-3 rounded-lg border border-line p-3.5 sm:grid-cols-2" onSubmit={submits((f) => act(async () => {
      const value = (name: string) => String(f.get(name) ?? "");
      const r = await addContact({ company_id: company, name: value("name"), title: value("title"), kind: value("kind") as keyof typeof CONTACT_KINDS, profile_url: value("profile_url"), email: value("email") });
      if (r.ok) setOpen(false);
      return r;
    }, "Person saved"))}>
      <label className="space-y-1.5"><span className="text-muted">Name</span><input name="name" required maxLength={120} className="field" /></label>
      <label className="space-y-1.5"><span className="text-muted">Kind</span><select name="kind" defaultValue="recruiter" className="field">{Object.entries(CONTACT_KINDS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="space-y-1.5 sm:col-span-2"><span className="text-muted">Job title</span><input name="title" maxLength={160} className="field" /></label>
      <label className="space-y-1.5"><span className="text-muted">Profile link</span><input name="profile_url" type="url" maxLength={1000} placeholder="https://" className="field" /></label>
      <label className="space-y-1.5"><span className="text-muted">Work email</span><input name="email" type="email" maxLength={200} className="field" /></label>
      <div className="flex gap-2 sm:col-span-2"><Button type="submit" tone="primary" disabled={pending}>Save</Button><Button onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}
