import type { SupabaseClient } from "@supabase/supabase-js";
import { signJob } from "@fairlead/core/signing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collect, lock, putBack, unlock, type Backup } from "../../scripts/backup-file.ts";
import { admin, anon, clean, SIGNING_KEY, signIn } from "./local.ts";

let owner: SupabaseClient, worker: SupabaseClient, stranger: SupabaseClient, backup: Backup;
const PASS = "four quiet random words";
const [cv, notes, extra] = [1, 2, 3].map(() => `${crypto.randomUUID()}.pdf`) as [string, string, string];
const pdf = (text: string) => new Blob([`%PDF-1.4 ${text}`], { type: "application/pdf" });
const add = async (table: string, row: object) => {
  const { data, error } = await admin.from(table).insert(row).select("*").single();
  expect(error, table).toBeNull();
  return data!;
};
const removeFiles = async () => { await admin.storage.from("resumes").remove([cv, extra]); await admin.storage.from("documents").remove([notes]); };

beforeAll(async () => {
  [owner, worker, stranger] = [await signIn("owner", "owner"), await signIn("worker", "worker"), await signIn("stranger")];
  await clean();
  await admin.from("profile").upsert({ id: true, data: { name: "Asha Example" } });
  const job = signJob({ kind: "discover", params: { target: 5 } }, SIGNING_KEY);
  await owner.from("agent_jobs").insert(job);
  await add("agent_events", { job_id: job.id, kind: "stage", message: "Reading boards" });
  const company = await add("companies", { name: "Acme", name_key: "acme" });
  const opportunity = await add("opportunities", { title: "Backend Intern", role_family: "backend", company_id: company.id, dedupe_key: "acme-backend", job_id: job.id, apply_url: "https://acme.example/1", canonical_url: "https://acme.example/1" });
  await admin.storage.from("resumes").upload(cv, pdf("my cv"));
  const resume = await add("resumes", { version: 1, series: crypto.randomUUID(), author: "owner", title: "CV", kind: "upload", file_path: cv, file_name: "cv.pdf" });
  const { data: found } = await admin.from("applications").select("*").eq("opportunity_id", opportunity.id).maybeSingle();
  const application = found ?? await add("applications", { opportunity_id: opportunity.id });
  await admin.from("applications").update({ stage: "applied", resume_id: resume.id }).eq("id", application.id);
  const email = await add("emails", { gmail_id: "18c0000a", status: "done", kind: "interview", received_at: new Date().toISOString(), application_id: application.id });
  const round = await add("interviews", { application_id: application.id, kind: "technical", email_id: email.id });
  await admin.from("emails").update({ interview_id: round.id }).eq("id", email.id);
  const contact = await add("contacts", { name: "Priya Nair", company_id: company.id, kind: "founder" });
  const first = await add("outreach", { application_id: application.id, contact_id: contact.id, channel: "email", purpose: "cold_email", body: "Hello — ₹ नमस्ते" });
  await add("outreach", { application_id: application.id, contact_id: contact.id, channel: "email", purpose: "follow_up", body: "Still open?", parent_id: first.id });
  await admin.storage.from("documents").upload(notes, pdf("offer"));
  await add("documents", { application_id: application.id, title: "Offer", kind: "other", file_path: notes, file_name: "offer.pdf", bytes: 14 });
  await admin.from("mail_state").update({ synced_to: "2026-12-29T10:00:00Z", reminders: false, connected: true, address: "asha@mail.test" }).eq("id", true);
  backup = await collect(admin);
});
afterAll(async () => { await removeFiles(); await clean(); });

describe("a backup", () => {
  it("can be read or put back only with the service key", async () => {
    for (const c of [owner, worker, stranger, anon]) {
      expect((await c.rpc("backup_data")).error).toBeTruthy();
      expect((await c.rpc("restore_data", { p_tables: backup.tables })).error).toBeTruthy();
    }
  });
  it("holds every table with data that is yours", async () => {
    const { data } = await admin.rpc("backup_data");
    const res = await fetch(`${(admin as unknown as { supabaseUrl: string }).supabaseUrl}/rest/v1/`, { headers: { apikey: (admin as unknown as { supabaseKey: string }).supabaseKey } });
    const all = Object.keys(((await res.json()) as { definitions: object }).definitions);
    // The worker's last sign of life is the only thing left out.
    expect(Object.keys(data).sort()).toEqual(all.filter((t) => t !== "worker_status").sort());
    expect(backup.files.map((f) => f.path).sort()).toEqual([cv, notes].sort());
  });
  it("opens only with its passphrase, and not after a change", async () => {
    const file = await lock(backup, PASS);
    expect(file.includes("Asha")).toBe(false);
    expect(await unlock(file, PASS)).toEqual(backup);
    await expect(unlock(file, `${PASS}!`)).rejects.toThrow("Wrong passphrase");
    for (const at of [20, 40, file.length - 1]) { const bad = Buffer.from(file); bad[at]! ^= 1; await expect(unlock(bad, PASS)).rejects.toThrow("Wrong passphrase"); }
    await expect(unlock(file.subarray(0, file.length - 9), PASS)).rejects.toThrow("Wrong passphrase");
    await expect(unlock(Buffer.from("something else"), PASS)).rejects.toThrow("not a Fairlead backup");
  });
});

describe("a restore", () => {
  it("brings back every row, link and file, and nothing else", async () => {
    await removeFiles();
    await clean();
    await admin.storage.from("resumes").upload(extra, pdf("later"));
    await add("resumes", { version: 1, series: crypto.randomUUID(), author: "owner", title: "Later", kind: "upload", file_path: extra, file_name: "later.pdf" });
    await putBack(admin, backup);
    const now = await collect(admin);
    for (const t of Object.keys(backup.tables).filter((x) => !["agent_jobs", "mail_state"].includes(x))) expect(now.tables[t], t).toEqual(backup.tables[t]);
    expect(await (await admin.storage.from("resumes").download(cv)).data!.text()).toBe("%PDF-1.4 my cv");
    expect((await admin.storage.from("resumes").download(extra)).error).toBeTruthy();
    // What was waiting stays stopped, and Gmail's connection is not brought back from the past.
    expect(now.tables.agent_jobs).toMatchObject([{ status: "cancelled" }]);
    expect(now.tables.mail_state).toMatchObject([{ connected: false, address: null, reminders: false }]);
  });
  it("leaves the rules working for new changes", async () => {
    const { data: app } = await owner.from("applications").select("id").single();
    const before = backup.tables.application_events!.length;
    expect((await owner.from("applications").update({ stage: "outreach" }).eq("id", app!.id)).error).toBeNull();
    expect((await owner.from("application_events").select("id")).data).toHaveLength(before + 1);
    const { data: draft } = await owner.from("outreach").select("id").is("parent_id", null).single();
    expect((await owner.from("outreach").update({ status: "sent" }).eq("id", draft!.id).select()).error).toBeTruthy();
  });
  it("changes nothing when a row does not fit, a newer version made it, or a run is active", async () => {
    const before = (await collect(admin)).tables;
    const tables = (over: object) => ({ p_tables: { ...backup.tables, ...over } });
    const broken = backup.tables.documents!.map((d) => ({ ...d, application_id: crypto.randomUUID() }));
    expect((await admin.rpc("restore_data", tables({ documents: broken }))).error?.message).toContain("foreign key");
    expect((await admin.rpc("restore_data", tables({ future: [] }))).error?.message).toContain("backup_is_newer");
    expect((await admin.rpc("restore_data", tables({ companies: backup.tables.companies!.map((c) => ({ ...c, future: 1 })) }))).error?.message).toContain("backup_is_newer");
    expect((await admin.rpc("restore_data", { p_tables: {} })).error?.message).toContain("not_a_backup");
    expect((await collect(admin)).tables).toEqual(before);
    await owner.from("agent_jobs").insert(signJob({ kind: "discover", params: { target: 5 } }, SIGNING_KEY));
    expect((await worker.rpc("claim_job")).data).toHaveLength(1);
    await expect(putBack(admin, backup)).rejects.toThrow("Your Mac is working on something");
  });
  it("accepts a backup made before a column existed", async () => {
    await admin.from("agent_jobs").update({ status: "failed" }).eq("status", "running");
    const old = structuredClone(backup);
    for (const a of old.tables.applications!) delete a.notes;
    await putBack(admin, old);
    expect((await owner.from("applications").select("notes").single()).data!.notes).toBe("");
  });
});
