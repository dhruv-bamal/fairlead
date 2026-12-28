import type { SupabaseClient } from "@supabase/supabase-js";
import { dedupeKey, companyKey } from "@fairlead/core";
import { signJob } from "@fairlead/core/signing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { admin, anon, clean, SIGNING_KEY, signIn } from "./local.ts";

let owner: SupabaseClient, worker: SupabaseClient, stranger: SupabaseClient;
const TABLES = ["profile", "agent_jobs", "agent_events", "worker_status", "companies", "company_boards",
  "opportunities", "opportunity_sources", "matches", "applications", "application_events", "resumes", "contacts", "strategies", "application_tasks", "outreach", "mail_state", "emails", "interviews", "preparations", "documents"];
const discover = () => signJob({ kind: "discover", params: { target: 5 } }, SIGNING_KEY);
const posting = (over: Record<string, unknown> = {}) => {
  const p = { company: "Acme AI", title: "Backend Intern", location: "Noida", ...over } as Record<string, string>;
  return {
    company_key: companyKey(p.company!), dedupe_key: dedupeKey(p.company!, p.title!, p.location), role_family: "backend",
    work_mode: "onsite", employment_type: "internship", ppo: "unknown", vacancy: "open", source_kind: "ats", skills: ["Node.js"],
    apply_url: "https://acme.example/jobs/1", canonical_url: "https://acme.example/jobs/1", source_url: "https://acme.example/jobs/1", ...p,
  };
};
const startJob = async () => {
  const job = discover();
  expect((await owner.from("agent_jobs").insert(job)).error).toBeNull();
  const { data } = await worker.rpc("claim_job");
  expect(data).toHaveLength(1);
  return job.id;
};

beforeAll(async () => {
  [owner, worker, stranger] = [await signIn("owner", "owner"), await signIn("worker", "worker"), await signIn("stranger")];
  await admin.from("profile").upsert({ id: true, data: { name: "Test Person" } });
});
beforeEach(clean);

describe("who can see what", () => {
  it.each(TABLES)("%s is hidden from strangers and anonymous callers", async (t) => {
    const { data } = await stranger.from(t).select("*").limit(1);
    expect(data ?? []).toEqual([]);
    const res = await anon.from(t).select("*").limit(1);
    expect(res.data ?? []).toEqual([]);
  });
  it("lets the owner read the profile", async () => {
    expect((await owner.from("profile").select("data").single()).data?.data).toBeTruthy();
  });
  it("reports roles correctly", async () => {
    expect((await owner.rpc("current_app_role")).data).toBe("owner");
    expect((await stranger.rpc("current_app_role")).data).toBeNull();
  });
  it("only the service key can assign roles", async () => {
    const id = (await stranger.auth.getUser()).data.user!.id;
    for (const c of [stranger, owner, worker, anon])
      expect((await c.rpc("provision_principal", { p_user: id, p_role: "owner" })).error).toBeTruthy();
  });
});

describe("starting work on the Mac", () => {
  it("only the owner can queue a job", async () => {
    for (const c of [stranger, worker, anon]) expect((await c.from("agent_jobs").insert(discover())).error).toBeTruthy();
    expect((await owner.from("agent_jobs").insert(discover())).error).toBeNull();
  });
  it("allows one active search, and three in a day", async () => {
    await startJob();
    expect((await owner.from("agent_jobs").insert(discover())).error?.code).toBe("23505");
    for (let i = 0; i < 3; i++) {
      const { data } = await admin.from("agent_jobs").select("id").eq("status", "running");
      if (data?.[0]) await worker.rpc("finish_job", { p_job: data[0].id, p_ok: true, p_error: null, p_summary: {} });
      if (i < 2) await startJob();
    }
    expect((await owner.from("agent_jobs").insert(discover())).error?.message).toContain("daily_search_limit");
  });
  it("cannot forge status or timestamps", async () => {
    const forged = await owner.from("agent_jobs").insert({ ...discover(), status: "succeeded" });
    expect(forged.error).toBeTruthy();
  });
  it("strangers and the owner cannot claim or finish jobs", async () => {
    const id = await startJob();
    for (const c of [stranger, owner]) {
      expect((await c.rpc("claim_job")).error).toBeTruthy();
      expect((await c.rpc("finish_job", { p_job: id, p_ok: true, p_error: null, p_summary: {} })).error).toBeTruthy();
    }
  });
  it("a cancelled job accepts no more results", async () => {
    const id = await startJob();
    await owner.rpc("cancel_job", { p_job: id });
    expect((await worker.rpc("record_opportunity", { p_job: id, p: posting() })).error?.message).toBe("job_not_running");
  });
  it("fails a job whose worker disappeared instead of retrying it", async () => {
    const id = await startJob();
    await admin.from("agent_jobs").update({ lease_expires_at: new Date(0).toISOString() }).eq("id", id);
    expect((await worker.rpc("claim_job")).data).toEqual([]);
    expect((await owner.from("agent_jobs").select("status").eq("id", id).single()).data?.status).toBe("failed");
  });
});

describe("the worker's reach", () => {
  it("cannot write tables directly", async () => {
    expect((await worker.from("opportunities").insert({ title: "x" })).error).toBeTruthy();
    expect((await worker.from("profile").update({ data: {} }).eq("id", true).select()).data ?? []).toEqual([]);
    expect((await worker.from("applications").select("id")).data ?? []).toEqual([]);
  });
  it("records a new posting once and remembers other sources", async () => {
    const id = await startJob();
    const rec = async (p: object) => (await worker.rpc("record_opportunity", { p_job: id, p })).data;
    expect((await rec(posting())).outcome).toBe("new");
    expect((await rec(posting())).outcome).toBe("duplicate");
    const repost = posting({ company: "Acme", title: "Intern, Backend", location: "Noida, UP", canonical_url: "https://x.example/9", apply_url: "https://x.example/9", source_url: "https://x.example/9" });
    expect((await rec(repost)).outcome).toBe("duplicate");
    expect((await owner.from("opportunity_sources").select("url")).data).toHaveLength(2);
    expect((await owner.from("applications").select("stage")).data).toEqual([{ stage: "discovered" }]);
  });
  it("keeps two different requisitions with the same title", async () => {
    const id = await startJob();
    const a = posting({ external_id: "lever:acme:1" });
    const b = posting({ external_id: "lever:acme:2", canonical_url: "https://acme.example/jobs/2" });
    expect((await worker.rpc("record_opportunity", { p_job: id, p: a })).data.outcome).toBe("new");
    expect((await worker.rpc("record_opportunity", { p_job: id, p: b })).data.outcome).toBe("new");
  });
  it("rejects script links", async () => {
    const id = await startJob();
    expect((await worker.rpc("record_opportunity", { p_job: id, p: posting({ apply_url: "javascript:alert(1)" }) })).error).toBeTruthy();
  });
});

describe("application history", () => {
  it("logs every stage change and cannot be edited", async () => {
    const id = await startJob();
    await worker.rpc("record_opportunity", { p_job: id, p: posting() });
    const app = (await owner.from("applications").select("id").single()).data!;
    await owner.from("applications").update({ stage: "applied" }).eq("id", app.id);
    const events = (await owner.from("application_events").select("kind,from_stage,to_stage,actor").order("id")).data;
    expect(events).toEqual([
      { kind: "created", from_stage: null, to_stage: "discovered", actor: "worker" },
      { kind: "stage", from_stage: "discovered", to_stage: "applied", actor: "owner" },
    ]);
    expect((await owner.from("applications").select("applied_at").single()).data?.applied_at).toBeTruthy();
    expect((await owner.from("application_events").delete().gt("id", 0)).error).toBeTruthy();
    expect((await owner.from("application_events").update({ detail: "x" }).gt("id", 0)).error).toBeTruthy();
    expect((await owner.from("applications").delete().eq("id", app.id)).error).toBeTruthy();
  });
  it("raises the profile version only when the profile changes", async () => {
    const read = async () => (await owner.from("profile").select("version").single()).data!.version;
    const before = await read();
    const data = { name: "Test Person", n: Math.random() };
    await owner.from("profile").update({ data }).eq("id", true);
    await owner.from("profile").update({ data }).eq("id", true);
    expect(await read()).toBe(before + 1);
  });
});

describe("resumes", () => {
  const content = { name: "Test Person" };
  const own = { kind: "profile", title: "Full profile", content, author: "profile" };
  it("numbers versions and never lets one change", async () => {
    for (const version of [1, 2]) expect((await owner.from("resumes").insert(own).select("version").single()).data).toEqual({ version });
    expect((await owner.from("resumes").update({ content: { name: "Changed" } }).neq("title", "")).error).toBeTruthy();
    expect((await owner.from("resumes").delete().neq("title", "")).error).toBeTruthy();
    expect((await owner.from("resumes").update({ archived_at: new Date().toISOString() }).eq("version", 1).select("id")).data).toHaveLength(1);
  });
  it("only the owner can add one, and not in Claude's name", async () => {
    for (const c of [stranger, worker, anon]) expect((await c.from("resumes").insert(own)).error).toBeTruthy();
    expect((await owner.from("resumes").insert({ ...own, author: "claude" })).error).toBeTruthy();
    expect((await owner.from("resumes").insert({ ...own, version: 9 })).error).toBeTruthy();
  });
  it("the worker can save one only during a resume job, and can read none", async () => {
    const job = await startJob();
    expect((await worker.rpc("record_resume", { p_job: job, p: { kind: "role", role_family: "backend", title: "X", content } })).error?.message).toBe("wrong_job_kind");
    await owner.from("resumes").insert(own);
    expect((await worker.from("resumes").select("id")).data).toEqual([]);
  });
  it("records which version was used for an application", async () => {
    const job = await startJob();
    await worker.rpc("record_opportunity", { p_job: job, p: posting() });
    const { data: r } = await owner.from("resumes").insert(own).select("id").single();
    const { data: a } = await owner.from("applications").update({ resume_id: r!.id }).not("id", "is", null).select("id").single();
    expect((await owner.from("application_events").select("detail").eq("application_id", a!.id).eq("kind", "resume").single()).data?.detail).toBe("Full profile, version 1");
  });
  it("keeps uploaded files private, small and to two types", async () => {
    const path = `${crypto.randomUUID()}.pdf`;
    const pdf = new Blob(["%PDF-1.4 test"], { type: "application/pdf" });
    for (const c of [stranger, worker, anon]) expect((await c.storage.from("resumes").upload(path, pdf)).error).toBeTruthy();
    expect((await owner.storage.from("resumes").upload(path, pdf)).error).toBeNull();
    for (const c of [stranger, worker, anon]) expect((await c.storage.from("resumes").download(path)).error).toBeTruthy();
    expect((await fetch(owner.storage.from("resumes").getPublicUrl(path).data.publicUrl)).ok).toBe(false);
    expect((await owner.storage.from("resumes").upload("x.html", new Blob(["<b>"], { type: "text/html" }))).error).toBeTruthy();
    expect((await owner.storage.from("resumes").upload("big.pdf", new Blob([new Uint8Array(5_300_000)], { type: "application/pdf" }))).error).toBeTruthy();
    await owner.storage.from("resumes").remove([path]);
  });
  it("keeps documents private too, and refuses web pages", async () => {
    const path = `${crypto.randomUUID()}.txt`;
    const text = new Blob(["Offer notes"], { type: "text/plain" });
    for (const c of [stranger, worker, anon]) expect((await c.storage.from("documents").upload(path, text)).error).toBeTruthy();
    expect((await owner.storage.from("documents").upload(path, text)).error).toBeNull();
    for (const c of [stranger, worker, anon]) {
      expect((await c.storage.from("documents").download(path)).error).toBeTruthy();
      await c.storage.from("documents").remove([path]);
    }
    expect((await owner.storage.from("documents").download(path)).data?.size).toBe(11);
    expect((await fetch(owner.storage.from("documents").getPublicUrl(path).data.publicUrl)).ok).toBe(false);
    expect((await owner.storage.from("documents").upload("x.html", new Blob(["<b>"], { type: "text/html" }))).error).toBeTruthy();
    await owner.storage.from("documents").remove([path]);
  });
});
