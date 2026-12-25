"use client";
import type { ResumeContent } from "@fairlead/core";
import { Archive, ArchiveRestore, Pencil, Trash2, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { archiveResume, saveResumeEdit } from "@/lib/actions";
import type { Resume } from "@/lib/data";
import { stamp } from "@/lib/format";
import { ResumeLinks } from "./resume-links";
import { Button, Tag } from "./ui";

export function ResumeSheet({ resume, onClose, onOpen }: { resume: Resume | null; onClose: () => void; onOpen: (id: string) => void }) {
  return (
    <Dialog.Root open={!!resume} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-black/20" />
        <Dialog.Content aria-describedby={undefined} className="animate-panel fixed inset-y-0 right-0 z-40 w-[min(46rem,100vw)] overflow-auto border-l border-line bg-panel shadow-xl">
          {resume && <Body key={resume.id} resume={resume} onOpen={onOpen} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="border-t border-line px-6 py-5"><h3 className="mb-3 font-semibold">{title}</h3>{children}</section>
);

function Body({ resume: r, onOpen }: { resume: Resume; onOpen: (id: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const { notes = [], matched_terms = [], missing_terms = [], returned = [] } = r.detail;
  return (
    <>
      <div className="px-6 py-5">
        <div className="flex items-start justify-between gap-4">
          <div><Dialog.Title className="text-lg leading-snug font-semibold">{r.title}</Dialog.Title><p className="mt-1 text-muted">Version {r.version}, saved {stamp(r.created_at)}</p></div>
          <Dialog.Close asChild><button type="button" aria-label="Close" className="rounded-md p-1.5 text-muted hover:bg-raised hover:text-ink"><X size={16} /></button></Dialog.Close>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <ResumeLinks id={r.id} upload={r.kind === "upload"} />
          {r.content && !editing && <Button onClick={() => setEditing(true)}><Pencil size={13} aria-hidden /> Edit</Button>}
          <Button tone="ghost" disabled={pending} onClick={() => start(async () => { const x = await archiveResume(r.id, !r.archived_at); if (!x.ok) toast.error(x.message); })}>
            {r.archived_at ? <><ArchiveRestore size={13} aria-hidden /> Restore</> : <><Archive size={13} aria-hidden /> Archive</>}
          </Button>
        </div>
      </div>
      {r.kind === "upload" && <Section title="File"><p>{r.file_name}</p><p className="mt-1 text-muted">Uploaded files are kept as they are. To tailor one, put its facts in your profile.</p></Section>}
      {editing && r.content ? <Editor resume={r} content={r.content} onDone={(id) => { setEditing(false); if (id) onOpen(id); }} /> : r.content && (
        <>
          {r.author !== "profile" && (notes.length > 0 || matched_terms.length > 0 || missing_terms.length > 0) && (
            <Section title="How it fits">
              <div className="space-y-4">
                {notes.length > 0 && <ul className="list-disc space-y-1 pl-4 marker:text-muted">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
                {matched_terms.length > 0 && <div><p className="mb-1.5 text-muted">Asked for, and on this resume</p><div className="flex flex-wrap gap-1.5">{matched_terms.map((t) => <Tag key={t}>{t}</Tag>)}</div></div>}
                {missing_terms.length > 0 && <div><p className="mb-1.5 text-muted">Asked for, but not in your profile or not included</p><div className="flex flex-wrap gap-1.5">{missing_terms.map((t) => <Tag key={t} className="border-dashed text-warn">{t}</Tag>)}</div></div>}
              </div>
            </Section>
          )}
          {returned.length > 0 && r.author === "claude" && (
            <Section title="Returned to your own words">
              <p className="mb-3 text-muted">These suggestions said more than your profile does, so they were not used.</p>
              <ul className="space-y-3">{returned.map((x) => <li key={x.suggested}><p className="text-muted line-through">{x.suggested}</p><p className="mt-0.5 text-xs text-warn">{x.reason}.</p></li>)}</ul>
            </Section>
          )}
          <Section title="Resume"><Preview c={r.content} /></Section>
        </>
      )}
    </>
  );
}

const Line = ({ b }: { b: { text: string; source: string } }) => (
  <li>{b.text}{b.source && b.source !== b.text && <span className="mt-0.5 block text-xs text-muted">Your profile says: {b.source}</span>}</li>
);
const Heading = ({ children }: { children: React.ReactNode }) => <h4 className="mt-5 mb-1.5 border-b border-line pb-1 font-semibold">{children}</h4>;
const List = ({ items }: { items: { text: string; source: string }[] }) => <ul className="list-disc space-y-1.5 pl-4 marker:text-muted">{items.map((b, i) => <Line key={i} b={b} />)}</ul>;

function Preview({ c }: { c: ResumeContent }) {
  return (
    <div className="leading-relaxed">
      <p className="text-lg font-semibold">{c.name}</p>
      <p className="text-muted">{c.headline}</p>
      <p className="text-xs text-muted">{[c.email, c.phone, c.location, ...c.links.map((l) => l.url.replace("https://", ""))].filter(Boolean).join(" · ")}</p>
      {c.summary && <><Heading>Summary</Heading><p>{c.summary}</p></>}
      {c.skills.length > 0 && <><Heading>Skills</Heading>{c.skills.map((s) => <p key={s.group}><strong className="font-semibold">{s.group}:</strong> {s.items.join(", ")}</p>)}</>}
      {c.projects.length > 0 && <><Heading>Projects</Heading><div className="space-y-3">{c.projects.map((p) => <div key={p.name}><p className="flex justify-between gap-4"><strong className="font-semibold">{p.name}</strong><span className="text-muted">{p.period}</span></p><p className="text-xs text-muted">{p.stack}</p><List items={p.bullets} /></div>)}</div></>}
      {c.achievements.length > 0 && <><Heading>Achievements</Heading><List items={c.achievements} /></>}
      {c.certifications.length > 0 && <><Heading>Certifications</Heading><List items={c.certifications.map((text) => ({ text, source: "" }))} /></>}
      {c.experience.length > 0 && <><Heading>Experience</Heading><div className="space-y-3">{c.experience.map((e) => <div key={e.org + e.role}><p className="flex justify-between gap-4"><strong className="font-semibold">{e.role}, {e.org}</strong><span className="text-muted">{e.period}</span></p><List items={e.bullets} /></div>)}</div></>}
      {c.education.length > 0 && <><Heading>Education</Heading>{c.education.map((e) => <p key={e.school + e.degree} className="flex justify-between gap-4"><span>{e.school}, {e.degree}{e.result && `, ${e.result}`}</span><span className="shrink-0 text-muted">{e.period}</span></p>)}</>}
    </div>
  );
}

const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => <button type="button" aria-label={`Remove ${label}`} title="Remove" onClick={onClick} className="mt-1 shrink-0 rounded-md p-1.5 text-muted hover:bg-raised hover:text-bad"><Trash2 size={14} /></button>;
const drop = <T,>(items: T[], i: number) => items.filter((_, n) => n !== i);
const swap = <T,>(items: T[], i: number, item: T) => items.map((x, n) => (n === i ? item : x));

function Editor({ resume, content, onDone }: { resume: Resume; content: ResumeContent; onDone: (id?: string) => void }) {
  // Spaces after commas make the skill boxes readable. Saving trims them.
  const [c, setC] = useState(() => ({ ...content, skills: content.skills.map((s) => ({ ...s, items: s.items.map((x, i) => (i ? ` ${x}` : x)) })) }));
  const [pending, start] = useTransition();
  const set = (change: Partial<ResumeContent>) => setC((now) => ({ ...now, ...change }));
  type Row = { text: string; source: string };
  const rows = (label: string, items: Row[], change: (next: Row[]) => void) => (
    <div className="space-y-2">{items.map((b, i) => (
      <div key={i} className="flex items-start gap-1">
        <textarea aria-label={`${label}, line ${i + 1}`} className="field resize-y" rows={2} maxLength={600} value={b.text} onChange={(e) => change(swap(items, i, { ...b, text: e.target.value }))} />
        <Remove label={`${label}, line ${i + 1}`} onClick={() => change(drop(items, i))} />
      </div>
    ))}</div>
  );
  const save = () => {
    const tidy = (items: Row[]) => items.filter((b) => b.text.trim());
    const next = { ...c, skills: c.skills.map((s) => ({ ...s, items: s.items.map((i) => i.trim()).filter(Boolean) })).filter((s) => s.items.length), projects: c.projects.map((p) => ({ ...p, bullets: tidy(p.bullets) })), experience: c.experience.map((x) => ({ ...x, bullets: tidy(x.bullets) })), achievements: tidy(c.achievements) };
    start(async () => {
      const r = await saveResumeEdit(resume.id, next);
      if (!r.ok) return void toast.error(r.message);
      toast.success("Saved as a new version");
      onDone(r.id);
    });
  };
  return (
    <div className="border-t border-line">
      <div className="space-y-6 px-6 py-5">
        <p className="text-muted">Saving makes a new version. The one you started from stays unchanged.</p>
        <label className="block space-y-1.5"><span className="font-semibold">Headline</span><input className="field" maxLength={200} value={c.headline} onChange={(e) => set({ headline: e.target.value })} /></label>
        <label className="block space-y-1.5"><span className="font-semibold">Summary</span><textarea className="field resize-y" rows={3} maxLength={1200} value={c.summary} onChange={(e) => set({ summary: e.target.value })} /></label>
        <fieldset className="space-y-2"><legend className="mb-1.5 font-semibold">Skills, separated by commas</legend>
          {c.skills.map((s, i) => <div key={i} className="flex items-start gap-1"><label className="grid flex-1 grid-cols-[9rem_1fr] items-center gap-2"><span className="text-muted">{s.group}</span><input className="field" value={s.items.join(",")} onChange={(e) => set({ skills: swap(c.skills, i, { ...s, items: e.target.value.split(",") }) })} /></label><Remove label={s.group} onClick={() => set({ skills: drop(c.skills, i) })} /></div>)}
        </fieldset>
        {c.projects.map((p, i) => <fieldset key={i}><legend className="mb-1.5 flex w-full items-center justify-between font-semibold">{p.name}<Remove label={p.name} onClick={() => set({ projects: drop(c.projects, i) })} /></legend>{rows(p.name, p.bullets, (bullets) => set({ projects: swap(c.projects, i, { ...p, bullets }) }))}</fieldset>)}
        {c.achievements.length > 0 && <fieldset><legend className="mb-1.5 font-semibold">Achievements</legend>{rows("Achievements", c.achievements, (achievements) => set({ achievements }))}</fieldset>}
        {c.certifications.length > 0 && <fieldset><legend className="mb-1.5 font-semibold">Certifications</legend>{rows("Certifications", c.certifications.map((text) => ({ text, source: "" })), (next) => set({ certifications: next.map((x) => x.text) }))}</fieldset>}
        {c.experience.map((x, i) => <fieldset key={i}><legend className="mb-1.5 flex w-full items-center justify-between font-semibold">{x.role}, {x.org}<Remove label={`${x.role}, ${x.org}`} onClick={() => set({ experience: drop(c.experience, i) })} /></legend>{rows(x.role, x.bullets, (bullets) => set({ experience: swap(c.experience, i, { ...x, bullets }) }))}</fieldset>)}
        <fieldset><legend className="mb-1.5 font-semibold">Education</legend>{c.education.map((e, i) => <div key={i} className="flex items-center justify-between gap-2"><span>{e.school}, {e.degree}{e.result && `, ${e.result}`}</span><Remove label={e.degree} onClick={() => set({ education: drop(c.education, i) })} /></div>)}</fieldset>
      </div>
      <div className="sticky bottom-0 flex justify-end gap-2 border-t border-line bg-panel px-6 py-3"><Button onClick={() => onDone()}>Cancel</Button><Button tone="primary" onClick={save} disabled={pending}>Save new version</Button></div>
    </div>
  );
}
