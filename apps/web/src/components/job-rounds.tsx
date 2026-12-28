"use client";
import { DOCUMENT_KINDS, DOCUMENT_TYPES, ROUND_RESULTS, roundName, type DocumentKind, type DocumentType } from "@fairlead/core";
import { Download, Plus, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { deleteDocument, registerDocument, type Result } from "@/lib/actions";
import type { Round, SavedDocument } from "@/lib/data";
import { dayLabel, whenLabel } from "@/lib/format";
import { browserDb } from "@/lib/supabase-browser";
import type { Act } from "./messages";
import { RoundForm } from "./round-form";
import { Button, Section, submits } from "./ui";

type Common = { application: string; act: Act; pending: boolean };
export function RoundsSection({ application, rounds, act, pending }: Common & { rounds: Round[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <Section title="Interviews and tests">
      <div className="space-y-4">
        {rounds.length > 0 && <ul className="divide-y divide-line">{rounds.map((r) => (
          <li key={r.id}><Link href={`/interviews?round=${r.id}`} className="grid grid-cols-[1fr_auto] items-baseline gap-3 py-2 hover:text-accent"><span><span className="font-medium">{roundName(r)}</span> <span className="text-muted">{whenLabel(r)}</span></span><span className="text-xs text-muted">{r.status === "done" ? ROUND_RESULTS[r.result!] : "Open"}</span></Link></li>
        ))}</ul>}
        {adding ? <RoundForm target={{ application }} act={act} pending={pending} onDone={() => setAdding(false)} /> : <Button onClick={() => setAdding(true)}><Plus size={13} aria-hidden /> Add a round</Button>}
      </div>
    </Section>
  );
}

const MAX = 10 * 1024 * 1024;
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
async function store(application_id: string, f: FormData): Promise<Result> {
  const file = f.get("file") as File;
  const ending = file.name.split(".").pop()?.toLowerCase().replace("jpeg", "jpg") ?? "";
  if (!(ending in DOCUMENT_TYPES)) return { ok: false, message: "Choose a PDF, Word (.docx), PNG, JPG or text file." };
  if (!file.size || file.size > MAX) return { ok: false, message: file.size ? "The file is larger than 10 MB." : "That file is empty." };
  // Goes straight to private storage, then the server checks and records it.
  const file_path = `${crypto.randomUUID()}.${ending}`;
  const { error } = await browserDb().storage.from("documents").upload(file_path, file, { contentType: DOCUMENT_TYPES[ending as DocumentType] });
  if (error) return { ok: false, message: "The upload did not finish. Try again." };
  return registerDocument({ application_id, file_path, file_name: file.name.slice(-200), kind: String(f.get("kind")) as DocumentKind, title: String(f.get("title")).trim() || file.name.slice(0, 200) });
}

export function DocumentsSection({ application, documents, act, pending }: Common & { documents: SavedDocument[] }) {
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  return (
    <Section title="Documents">
      <div className="space-y-4">
        {documents.length > 0 && <ul className="divide-y divide-line">{documents.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <span className="min-w-0"><span className="block truncate">{d.title}</span><span className="block text-xs text-muted">{DOCUMENT_KINDS[d.kind]}, {size(d.bytes)}, added {dayLabel(d.created_at)}</span></span>
            {asking === d.id ? <span className="flex items-center gap-2 text-xs"><span>Delete for good?</span><Button disabled={pending} className="text-bad" onClick={() => act(() => deleteDocument(d.id), "Deleted")}>Delete</Button><Button onClick={() => setAsking(null)}>Keep</Button></span> : (
              <span className="flex items-center gap-1">
                <a href={`/api/documents/${d.id}`} aria-label={`Download ${d.title}`} className="rounded-md p-1.5 text-muted hover:bg-raised hover:text-ink"><Download size={14} /></a>
                <button type="button" aria-label={`Delete ${d.title}`} onClick={() => setAsking(d.id)} className="rounded-md p-1.5 text-muted hover:bg-raised hover:text-ink"><Trash2 size={14} /></button>
              </span>
            )}
          </li>
        ))}</ul>}
        {adding ? (
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={submits((f) => act(async () => { const r = await store(application, f); if (r.ok) setAdding(false); return r; }, "Saved"))}>
            <label className="space-y-1.5 sm:col-span-2"><span className="text-muted">File, up to 10 MB</span><input name="file" type="file" required accept=".pdf,.docx,.png,.jpg,.jpeg,.txt" className="field" /></label>
            <label className="space-y-1.5"><span className="text-muted">Kind</span><select name="kind" defaultValue="other" className="field">{Object.entries(DOCUMENT_KINDS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            <label className="space-y-1.5"><span className="text-muted">Name (optional)</span><input name="title" maxLength={200} className="field" /></label>
            <div className="flex gap-2 sm:col-span-2"><Button type="submit" tone="primary" disabled={pending}>Save file</Button><Button onClick={() => setAdding(false)}>Close</Button></div>
          </form>
        ) : <Button onClick={() => setAdding(true)}><Upload size={13} aria-hidden /> Add a file</Button>}
      </div>
    </Section>
  );
}
