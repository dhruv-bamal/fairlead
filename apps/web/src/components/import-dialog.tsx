"use client";
import type { Job } from "@/lib/data";
import { Dialog } from "radix-ui";
import { useState, useTransition } from "react";
import { requestJob } from "@/lib/actions";
import { Button, submits } from "./ui";

/** With a job, the posting completes that job instead of adding a new one. */
export function ImportDialog({ open, onOpenChange, job }: { open: boolean; onOpenChange: (open: boolean) => void; job?: Job }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = (form: FormData) =>
    start(async () => {
      const text = String(form.get("text")).trim();
      if (text.length < 80) return setError("Paste the full posting, at least 80 characters.");
      const result = await requestJob({ kind: "import", params: { url: String(form.get("url")).trim(), text, ...(job && { opportunity_id: job.id }) } });
      if (!result.ok) return setError(result.message);
      setError(null);
      onOpenChange(false);
    });
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[min(36rem,calc(100vw-2rem))] -translate-1/2 rounded-lg border border-line bg-panel p-5 shadow-xl">
          <Dialog.Title className="font-semibold">{job ? `Paste the posting for ${job.title}` : "Paste a job"}</Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-muted">Use this for LinkedIn, Wellfound or any post you found yourself. Claude reads only what you paste and does not open the page.</Dialog.Description>
          <form onSubmit={submits(submit)} className="mt-4 space-y-3">
            <label className="block space-y-1.5"><span>Link</span><input name="url" type="url" pattern="https://.*" title="A link that starts with https://" required className="field" placeholder="https://" /></label>
            <label className="block space-y-1.5"><span>Posting text</span><textarea name="text" required maxLength={15000} rows={10} className="field resize-y" /></label>
            <p role="alert" className="min-h-4 text-xs text-bad">{error}</p>
            <div className="flex justify-end gap-2"><Dialog.Close asChild><Button>Cancel</Button></Dialog.Close><Button type="submit" tone="primary" disabled={pending}>{job ? "Add posting" : "Add job"}</Button></div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
