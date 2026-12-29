"use client";
import { ROLE_FAMILIES, TAILOR_ROLES, type RoleFamily } from "@fairlead/core";
import { FilePlus2, Upload } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createProfileResume, registerUpload, requestJob } from "@/lib/actions";
import type { Resume } from "@/lib/data";
import { stamp } from "@/lib/format";
import { browserDb } from "@/lib/supabase-browser";
import { ResumeLinks } from "./resume-links";
import { ResumeSheet } from "./resume-sheet";
import { Button, Empty, Page, submits, Tag } from "./ui";

const KIND = { role: "For a role", job: "For a job", upload: "Uploaded" } as const;
const AUTHOR = { claude: "Tailored by Claude", owner: "Edited by you", profile: "Copied from your profile" } as const;

export function ResumesView({ resumes, profileVersion, working, initial }: { resumes: Resume[]; profileVersion: number | null; working: number; initial: string | null }) {
  const [selected, setSelected] = useState(initial);
  const [archived, setArchived] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pending, start] = useTransition();
  const shown = resumes.filter((r) => archived || !r.archived_at);
  const groups = [...Map.groupBy(shown, (r) => r.series).values()];
  const hidden = resumes.length - resumes.filter((r) => !r.archived_at).length;
  const stale = (r: Resume) => r.profile_version != null && profileVersion != null && r.profile_version < profileVersion;
  const by = (r: Resume) => (r.kind === "upload" ? (r.file_name ?? "") : AUTHOR[r.author]);

  const row = (r: Resume) => (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <button type="button" onClick={() => setSelected(r.id)} className="min-w-0 flex-[1_1_12rem] text-left">
        <span className="flex flex-wrap items-center gap-2"><span className="font-medium">{r.title}</span>{r.kind !== "profile" && <Tag>{KIND[r.kind]}</Tag>}{r.archived_at && <Tag className="text-muted">Archived</Tag>}</span>
        <span className="mt-1 block text-xs text-muted">Version {r.version} · {by(r)} · {stamp(r.created_at)}{stale(r) && <span className="text-warn"> · older than your profile</span>}</span>
      </button>
      <ResumeLinks id={r.id} upload={r.kind === "upload"} />
    </div>
  );

  return (
    <Page title="Resumes" actions={
      <>
        <label><span className="sr-only">Tailor for a kind of role</span>
          <select className="field w-auto" value="" disabled={pending || profileVersion == null} onChange={(e) => {
            const role_family = e.target.value as (typeof TAILOR_ROLES)[number];
            start(async () => { const r = await requestJob({ kind: "resume", params: { role_family } } as Parameters<typeof requestJob>[0]); if (r.ok) toast.message("Tailoring on your Mac"); else toast.error(r.message); });
          }}>
            <option value="" disabled>Tailor for a role…</option>
            {TAILOR_ROLES.map((f) => <option key={f} value={f}>{ROLE_FAMILIES[f]}</option>)}
          </select>
        </label>
        <Button disabled={pending || profileVersion == null} onClick={() => start(async () => { const r = await createProfileResume(); if (r.ok) toast.success("Saved a copy of your full profile"); else toast.error(r.message); })}><FilePlus2 size={14} aria-hidden /> From profile</Button>
        <Button onClick={() => setUploading(true)}><Upload size={14} aria-hidden /> Upload</Button>
      </>
    }>
      <div className="mx-auto max-w-4xl space-y-4 p-6">
        {working > 0 && <p role="status" className="text-muted">Your Mac is tailoring {working === 1 ? "a resume" : `${working} resumes`}. It appears here when it is ready.</p>}
        {groups.length === 0 ? (
          <Empty title="No resumes yet">Copy your profile, upload a file you already use, or open a job and choose “Tailor for this job”.</Empty>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
            {groups.map(([latest, ...older]) => (
              <li key={latest!.id} className="px-4 py-3">
                {row(latest!)}
                {older.length > 0 && <details className="mt-2"><summary className="text-xs text-muted">{older.length} older {older.length === 1 ? "version" : "versions"}</summary><ul className="mt-2 space-y-3 border-l border-line pl-4">{older.map((r) => <li key={r.id}>{row(r)}</li>)}</ul></details>}
              </li>
            ))}
          </ul>
        )}
        {hidden > 0 && <button type="button" onClick={() => setArchived(!archived)} className="text-xs text-muted underline underline-offset-2">{archived ? "Hide archived" : `Show ${hidden} archived`}</button>}
      </div>
      <ResumeSheet resume={resumes.find((r) => r.id === selected) ?? null} onClose={() => setSelected(null)} onOpen={setSelected} />
      <UploadDialog open={uploading} onClose={() => setUploading(false)} />
    </Page>
  );
}

const TYPES: Record<string, string> = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };

function UploadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [pending, start] = useTransition();
  const submit = (form: FormData) =>
    start(async () => {
      const file = form.get("file") as File;
      const type = file.name.split(".").pop()?.toLowerCase() ?? "";
      if (!TYPES[type]) return void toast.error("Choose a PDF or a Word (.docx) file.");
      if (file.size > 5 * 1024 * 1024) return void toast.error("The file is larger than 5 MB.");
      // Goes straight to private storage, then the server checks and records it.
      const path = `${crypto.randomUUID()}.${type}`;
      const { error } = await browserDb().storage.from("resumes").upload(path, file, { contentType: TYPES[type] });
      if (error) return void toast.error("The upload did not finish. Try again.");
      const r = await registerUpload({ path, fileName: file.name.slice(-200), title: String(form.get("title")), role_family: (String(form.get("role")) || null) as RoleFamily | null });
      if (!r.ok) return void toast.error(r.message);
      toast.success("Uploaded");
      onClose();
    });
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-black/20" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-40 w-[min(30rem,92vw)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-line bg-panel p-6 shadow-xl">
          <Dialog.Title className="text-lg font-semibold">Upload a resume</Dialog.Title>
          <Dialog.Description className="mt-1 text-muted">PDF or Word, up to 5 MB. Use the same name again to add a new version.</Dialog.Description>
          <form onSubmit={submits(submit)} className="mt-4 space-y-4">
            <label className="block space-y-1.5"><span className="text-muted">File</span><input name="file" type="file" required accept=".pdf,.docx" className="field" /></label>
            <label className="block space-y-1.5"><span className="text-muted">Name</span><input name="title" required maxLength={200} placeholder="Backend CV" className="field" /></label>
            <label className="block space-y-1.5"><span className="text-muted">Best for</span>
              <select name="role" className="field" defaultValue=""><option value="">Any role</option>{TAILOR_ROLES.map((f) => <option key={f} value={f}>{ROLE_FAMILIES[f]}</option>)}</select></label>
            <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button tone="primary" type="submit" disabled={pending}>{pending ? "Uploading…" : "Upload"}</Button></div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
