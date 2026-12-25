"use client";
import { Dialog } from "radix-ui";
import { useState, useTransition } from "react";
import { requestJob } from "@/lib/actions";
import { Button } from "./ui";

export function ImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = (form: FormData) =>
    start(async () => {
      const text = String(form.get("text")).trim();
      if (text.length < 80) return setError("Paste the full posting, at least 80 characters.");
      const result = await requestJob({ kind: "import", params: { url: String(form.get("url")).trim(), text } });
      if (!result.ok) return setError(result.message);
      setError(null);
      onOpenChange(false);
    });
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[min(36rem,calc(100vw-2rem))] -translate-1/2 rounded-lg border border-line bg-panel p-5 shadow-xl">
          <Dialog.Title className="font-semibold">Paste a job</Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-muted">Use this for LinkedIn, Wellfound or any post you found yourself. Claude reads only what you paste and does not open the page.</Dialog.Description>
          <form action={submit} className="mt-4 space-y-3">
            <label className="block space-y-1.5"><span>Link</span><input name="url" type="url" pattern="https://.*" title="A link that starts with https://" required className="field" placeholder="https://" /></label>
            <label className="block space-y-1.5"><span>Posting text</span><textarea name="text" required maxLength={15000} rows={10} className="field resize-y" /></label>
            <p role="alert" className="min-h-4 text-xs text-bad">{error}</p>
            <div className="flex justify-end gap-2"><Dialog.Close asChild><Button>Cancel</Button></Dialog.Close><Button type="submit" tone="primary" disabled={pending}>Add job</Button></div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
