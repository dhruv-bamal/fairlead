"use client";
import { useOptimistic } from "react";
import { updateMailSettings } from "@/lib/actions";
import type { MailState } from "@/lib/data";
import { stamp } from "@/lib/format";
import { useAct } from "./messages";

export function MailSettings({ state: saved }: { state: MailState }) {
  // The box changes at once, and goes back if saving fails.
  const [state, change] = useOptimistic(saved, (s, next: Partial<MailState>) => ({ ...s, ...next }));
  const [pending, act] = useAct();
  const box = (key: "daily_check" | "reminders", label: string, note: string, off = false) => (
    <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-0.5 accent-(--accent)" checked={state[key]} disabled={pending || off} onChange={(e) => { const on = e.target.checked; act(() => { change({ [key]: on }); return updateMailSettings({ [key]: on }); }); }} />
      <span>{label}<span className="block text-xs text-muted">{note}</span></span></label>
  );
  return (
    <section><h2 className="mb-3 font-semibold">Gmail and daily check</h2>
      <p>{state.connected ? <>Connected to {state.address}{state.last_sync_at && `, last read ${stamp(state.last_sync_at)}`}.</> : state.error ?? "Gmail is not connected."}</p>
      <p className="mt-1 text-xs text-muted">
        {state.connected
          ? <>It can {new Intl.ListFormat("en-GB").format(["read email", ...(state.can_draft ? ["create drafts"] : []), ...(state.can_remind ? ["add reminders to your inbox"] : [])])}. It cannot send. To disconnect, run <code>npm run setup:gmail -- --disconnect</code> on your Mac.</>
          : <>Run <code>npm run setup:gmail</code> in the project folder on your Mac.</>}
      </p>
      <div className="mt-4 space-y-3">
        {box("daily_check", "Check once a day", "After 8 in the morning, when your Mac is on: reads new email, checks that jobs you plan to apply to are still open, and lists what is due. It never starts a job search.")}
        {box("reminders", "Put a reminder in my inbox", state.connected && !state.can_remind ? "Not allowed when Gmail was connected. Run the setup again to allow it." : "One email from you to you, only on days when something is due.", !state.daily_check || (state.connected && !state.can_remind))}
      </div>
    </section>
  );
}
