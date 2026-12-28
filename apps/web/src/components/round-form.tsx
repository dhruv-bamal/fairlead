"use client";
import { ROUND_KINDS, type RoundKind } from "@fairlead/core";
import { useState } from "react";
import { saveRound } from "@/lib/actions";
import type { Round } from "@/lib/data";
import type { Act } from "./messages";
import { Button, submits } from "./ui";

/** Adds a round to a job you pick or one that is already open, or edits a round. */
export function RoundForm({ target, round, jobs, act, pending, onDone }: {
  target?: { application: string } | { round: string }; round?: Round; jobs?: { id: string; label: string }[]; act: Act; pending: boolean; onDone: (id?: string) => void;
}) {
  const [kind, setKind] = useState<RoundKind>(round?.kind ?? "technical");
  const test = kind === "assessment";
  const submit = (f: FormData) => {
    const text = (key: string) => String(f.get(key) ?? "");
    act(async () => {
      const r = await saveRound(target ?? { application: text("job") }, { kind, name: text("name"), on_date: text("date"), at_time: text("time"), place: text("place"), notes: text("notes") });
      if (r.ok) onDone(r.id);
      return r;
    }, round ? "Saved" : "Added");
  };
  return (
    <form onSubmit={submits(submit)} className="grid gap-3 sm:grid-cols-2">
      {jobs && <label className="space-y-1.5 sm:col-span-2"><span className="text-muted">Job</span><select name="job" required defaultValue="" className="field"><option value="" disabled>Choose a job</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.label}</option>)}</select></label>}
      <label className="space-y-1.5"><span className="text-muted">Kind</span><select value={kind} onChange={(e) => setKind(e.target.value as RoundKind)} className="field">{Object.entries(ROUND_KINDS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="space-y-1.5"><span className="text-muted">Name (optional)</span><input name="name" maxLength={120} defaultValue={round?.name} placeholder={test ? "Online coding test" : "Round 2, system design"} className="field" /></label>
      <label className="space-y-1.5"><span className="text-muted">{test ? "Finish by" : "Date"}</span><input name="date" type="date" defaultValue={round?.on_date ?? ""} className="field" /></label>
      <label className="space-y-1.5"><span className="text-muted">Time in India</span><input name="time" type="time" defaultValue={round?.at_time?.slice(0, 5) ?? ""} className="field" /></label>
      <label className="space-y-1.5 sm:col-span-2"><span className="text-muted">Link or place</span><input name="place" maxLength={500} defaultValue={round?.place} className="field" /></label>
      <label className="space-y-1.5 sm:col-span-2"><span className="text-muted">What they told you about it</span><textarea name="notes" maxLength={5000} rows={3} defaultValue={round?.notes} className="field resize-y" placeholder="Who you will meet, how long it takes, which topics they named" /></label>
      <div className="flex gap-2 sm:col-span-2"><Button type="submit" tone="primary" disabled={pending}>{round ? "Save" : "Add"}</Button><Button onClick={() => onDone()}>Close</Button></div>
    </form>
  );
}
