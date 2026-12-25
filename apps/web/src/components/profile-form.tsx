"use client";
import type { Profile } from "@fairlead/core";
import { Plus, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveProfile } from "@/lib/actions";
import { Button } from "./ui";

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);
const commas = (s: string) => s.split(",").map((l) => l.trim()).filter(Boolean);
type Preferences = Profile["preferences"];

function Text({ label, value, onChange, area, hint, type }: { label: string; value: string; onChange: (v: string) => void; area?: number; hint?: string; type?: string }) {
  return (
    <label className="block space-y-1.5"><span className="text-muted">{label}</span>
      {area ? <textarea className="field resize-y" rows={area} value={value} onChange={(e) => onChange(e.target.value)} /> : <input className="field" type={type} value={value} onChange={(e) => onChange(e.target.value)} />}
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </label>
  );
}
/** Keeps what you type exactly as typed and only turns it into a list on the way out. */
function ListText({ value, parse, join, ...rest }: { label: string; value: string[]; parse: (s: string) => string[]; join: string; onChange: (v: string[]) => void; area?: number; hint?: string }) {
  const [raw, setRaw] = useState(value.join(join));
  return <Text {...rest} value={raw} onChange={(s) => { setRaw(s); rest.onChange(parse(s)); }} />;
}
const Block = ({ title, onAdd, children }: { title: string; onAdd?: () => void; children: React.ReactNode }) => (
  <section className="border-t border-line py-6 first:border-0 first:pt-0"><div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{title}</h2>{onAdd && <Button onClick={onAdd}><Plus size={14} aria-hidden /> Add</Button>}</div><div className="space-y-4">{children}</div></section>
);
const Item = ({ onRemove, children }: { onRemove: () => void; children: React.ReactNode }) => (
  <div className="relative space-y-3 rounded-lg border border-line bg-panel p-4 pr-12">{children}<button type="button" aria-label="Remove" onClick={onRemove} className="absolute top-3 right-3 rounded p-1.5 text-muted hover:bg-raised hover:text-bad"><Trash2 size={14} /></button></div>
);

export function ProfileForm({ initial }: { initial: Profile }) {
  const [p, setP] = useState(initial);
  // Stable keys, so removing one entry never shows another entry's text.
  const [keys, setKeys] = useState(() => ({ skills: initial.skills.map((_, i) => i), projects: initial.projects.map((_, i) => i), experience: initial.experience.map((_, i) => i), education: initial.education.map((_, i) => i), links: initial.links.map((_, i) => i) }));
  const [pending, start] = useTransition();
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setP((old) => ({ ...old, [k]: v }));
  const pref = <K extends keyof Preferences>(k: K, v: Preferences[K]) => setP((old) => ({ ...old, preferences: { ...old.preferences, [k]: v } }));
  type Lists = keyof typeof keys;
  const add = <K extends Lists>(k: K, item: Profile[K][number]) => { set(k, [...p[k], item] as Profile[K]); setKeys({ ...keys, [k]: [...keys[k], Date.now()] }); };
  const drop = (k: Lists, i: number) => { set(k, p[k].filter((_, n) => n !== i) as Profile[typeof k]); setKeys({ ...keys, [k]: keys[k].filter((_, n) => n !== i) }); };
  const edit = <K extends Lists>(k: K, i: number, change: Partial<Profile[K][number]>) => set(k, (p[k] as object[]).map((it, n) => (n === i ? { ...it, ...change } : it)) as Profile[K]);
  const number = (k: "internship_min_inr_month" | "internship_max_inr_month" | "full_time_min_lpa" | "full_time_max_lpa" | "graduation_year", label: string) => <Text label={label} type="number" value={p.preferences[k]?.toString() ?? ""} onChange={(v) => pref(k, v ? Number(v) : null)} />;
  const pair = "grid gap-4 sm:grid-cols-2";

  return (
    <form className="mx-auto max-w-3xl p-6 pb-24" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await saveProfile(p); if (r.ok) toast.success("Profile saved"); else toast.error(r.message); }); }}>
      <Block title="About you">
        <div className={pair}><Text label="Name" value={p.name} onChange={(v) => set("name", v)} /><Text label="Headline" value={p.headline} onChange={(v) => set("headline", v)} /><Text label="Email" type="email" value={p.email} onChange={(v) => set("email", v)} /><Text label="Phone" value={p.phone} onChange={(v) => set("phone", v)} /></div>
        <Text label="Location" value={p.location} onChange={(v) => set("location", v)} />
        <Text label="Summary" area={4} value={p.summary} onChange={(v) => set("summary", v)} />
      </Block>
      <Block title="What you want">
        <ListText label="Target roles" hint="Separate with commas" parse={commas} join=", " value={p.preferences.roles} onChange={(v) => pref("roles", v)} />
        <ListText label="Preferred locations" hint="Best first, separated with commas" parse={commas} join=", " value={p.preferences.locations} onChange={(v) => pref("locations", v)} />
        <div className={pair}>{number("internship_min_inr_month", "Internship from (₹ per month)")}{number("internship_max_inr_month", "Internship to (₹ per month)")}{number("full_time_min_lpa", "Full-time from (LPA)")}{number("full_time_max_lpa", "Full-time to (LPA)")}{number("graduation_year", "Graduation year")}<Text label="Availability" value={p.preferences.availability} onChange={(v) => pref("availability", v)} /></div>
        <div className="flex gap-6">{([["open_to_remote", "Open to remote"], ["open_to_international", "Open to other countries"]] as const).map(([k, label]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={p.preferences[k]} onChange={(e) => pref(k, e.target.checked)} />{label}</label>)}</div>
        <Text label="Anything else that matters" area={2} value={p.preferences.priorities} onChange={(v) => pref("priorities", v)} />
      </Block>
      <Block title="Skills" onAdd={() => add("skills", { group: "", items: [] })}>
        {p.skills.map((s, i) => <Item key={keys.skills[i]} onRemove={() => drop("skills", i)}><Text label="Group" value={s.group} onChange={(v) => edit("skills", i, { group: v })} /><ListText label="Skills" hint="Separate with commas. List only what you can defend in an interview." parse={commas} join=", " value={s.items} onChange={(v) => edit("skills", i, { items: v })} /></Item>)}
      </Block>
      <Block title="Projects" onAdd={() => add("projects", { name: "", stack: "", period: "", url: "", ai_assisted: false, bullets: [] })}>
        {p.projects.map((x, i) => <Item key={keys.projects[i]} onRemove={() => drop("projects", i)}><div className={pair}><Text label="Name" value={x.name} onChange={(v) => edit("projects", i, { name: v })} /><Text label="Built with" value={x.stack} onChange={(v) => edit("projects", i, { stack: v })} /><Text label="When" value={x.period} onChange={(v) => edit("projects", i, { period: v })} /><Text label="Link" value={x.url} onChange={(v) => edit("projects", i, { url: v })} /></div><ListText label="What you did" hint="One point per line" area={4} parse={lines} join={"\n"} value={x.bullets} onChange={(v) => edit("projects", i, { bullets: v })} /><label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={x.ai_assisted} onChange={(e) => edit("projects", i, { ai_assisted: e.target.checked })} />Built mostly with AI tools</label></Item>)}
      </Block>
      <Block title="Experience" onAdd={() => add("experience", { org: "", role: "", period: "", bullets: [] })}>
        {p.experience.map((x, i) => <Item key={keys.experience[i]} onRemove={() => drop("experience", i)}><div className={pair}><Text label="Organisation" value={x.org} onChange={(v) => edit("experience", i, { org: v })} /><Text label="Role" value={x.role} onChange={(v) => edit("experience", i, { role: v })} /></div><Text label="When" value={x.period} onChange={(v) => edit("experience", i, { period: v })} /><ListText label="What you did" hint="One point per line" area={3} parse={lines} join={"\n"} value={x.bullets} onChange={(v) => edit("experience", i, { bullets: v })} /></Item>)}
      </Block>
      <Block title="Education" onAdd={() => add("education", { school: "", degree: "", period: "", result: "" })}>
        {p.education.map((x, i) => <Item key={keys.education[i]} onRemove={() => drop("education", i)}><div className={pair}><Text label="School" value={x.school} onChange={(v) => edit("education", i, { school: v })} /><Text label="Degree or class" value={x.degree} onChange={(v) => edit("education", i, { degree: v })} /><Text label="When" value={x.period} onChange={(v) => edit("education", i, { period: v })} /><Text label="Result" value={x.result} onChange={(v) => edit("education", i, { result: v })} /></div></Item>)}
      </Block>
      <Block title="Achievements and certificates">
        <ListText label="Achievements" hint="One per line" area={4} parse={lines} join={"\n"} value={p.achievements} onChange={(v) => set("achievements", v)} />
        <ListText label="Certificates" hint="One per line" area={3} parse={lines} join={"\n"} value={p.certifications} onChange={(v) => set("certifications", v)} />
      </Block>
      <Block title="Links" onAdd={() => add("links", { label: "", url: "https://" })}>
        {p.links.map((x, i) => <Item key={keys.links[i]} onRemove={() => drop("links", i)}><div className={pair}><Text label="Label" value={x.label} onChange={(v) => edit("links", i, { label: v })} /><Text label="Link" value={x.url} onChange={(v) => edit("links", i, { url: v })} /></div></Item>)}
      </Block>
      <div className="fixed right-6 bottom-6"><Button type="submit" tone="primary" className="shadow-lg" disabled={pending}>{pending ? "Saving…" : "Save profile"}</Button></div>
    </form>
  );
}
