import { MailSettings } from "@/components/mail-settings";
import { Meter, Page } from "@/components/ui";
import { getAgent, getMailState } from "@/lib/data";
import { JOB_NAMES, stamp } from "@/lib/format";

export const metadata = { title: "Settings" };
type Usage = { model: string; input_tokens: number; output_tokens: number };

export default async function SettingsPage() {
  const [{ worker, runs }, { state }] = await Promise.all([getAgent(), getMailState()]);
  const quota = worker?.quota as { utilization?: number; rateLimitType?: string; resetsAt?: number; at?: string } | null | undefined;
  return (
    <Page title="Settings">
      <div className="mx-auto max-w-3xl space-y-8 p-6">
        <section><h2 className="mb-3 font-semibold">Your Mac</h2>
          {worker ? <p>Last seen {stamp(worker.last_seen_at)}, version {worker.version}. {worker.claude_ready ? "Claude is signed in." : worker.detail}</p> : <p className="text-muted">No Mac is connected yet. Follow “Connect your Mac” in the setup guide.</p>}
          {quota?.utilization != null && <div className="mt-4 max-w-sm"><p className="mb-2 text-muted">Claude {quota.rateLimitType === "five_hour" ? "five-hour" : "weekly"} limit: {Math.round(quota.utilization * 100)}% used{quota.at && `, as of ${stamp(quota.at)}`}</p><Meter value={Math.round(quota.utilization * 100)} max={100} label="Claude usage" /></div>}
        </section>
        <MailSettings state={state} />
        <section><h2 className="mb-3 font-semibold">Recent runs</h2>
          {runs.length === 0 ? <p className="text-muted">No runs yet.</p> : (
            <table className="w-full text-left"><thead className="text-xs text-muted"><tr><th className="py-1.5 font-normal">When</th><th className="font-normal">What</th><th className="font-normal">Result</th><th className="text-right font-normal">Tokens</th></tr></thead>
              <tbody className="divide-y divide-line">{runs.map((r) => {
                const tokens = ((r.summary.usage as Usage[] | undefined) ?? []).reduce((n, u) => n + u.input_tokens + u.output_tokens, 0);
                return <tr key={r.id}><td className="py-2 whitespace-nowrap">{stamp(r.requested_at)}</td><td>{JOB_NAMES[r.kind] ?? r.kind}</td><td className={r.status === "failed" ? "text-bad" : ""}>{r.error ?? r.status}</td><td className="text-right tabular-nums">{tokens ? tokens.toLocaleString("en-IN") : "–"}</td></tr>;
              })}</tbody></table>
          )}
        </section>
        <section><h2 className="mb-1 font-semibold">Export</h2><p className="mb-3 text-muted">These files contain personal data. Keep them somewhere private. They cannot be put back into Fairlead. For that, run <code className="rounded bg-raised px-1 py-0.5 text-ink">npm run backup</code> on your Mac.</p>
          <div className="flex gap-2">{(["csv", "json"] as const).map((f) => <a key={f} href={`/api/export?format=${f}`} download className="rounded-md border border-line bg-panel px-2.5 py-1.5 hover:bg-raised">{f === "csv" ? "Jobs as CSV" : "Everything as JSON"}</a>)}</div>
        </section>
      </div>
    </Page>
  );
}
