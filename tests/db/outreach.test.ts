import type { SupabaseClient } from "@supabase/supabase-js";
import { companyKey, dedupeKey } from "@fairlead/core";
import { signJob } from "@fairlead/core/signing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { admin, anon, clean, SIGNING_KEY, signIn } from "./local.ts";

let owner: SupabaseClient, worker: SupabaseClient, stranger: SupabaseClient;
let opportunity: string, application: string, company: string;
const start = async (kind: "strategy" | "discover") => {
  const job = signJob(kind === "discover" ? { kind, params: { target: 1 } } : { kind, params: { opportunity_id: opportunity } }, SIGNING_KEY);
  expect((await owner.from("agent_jobs").insert(job)).error).toBeNull();
  await worker.rpc("claim_job");
  return job.id;
};
const finish = (id: string) => worker.rpc("finish_job", { p_job: id, p_ok: true, p_error: null, p_summary: {} });
const move = (stage: string) => admin.from("applications").update({ stage }).eq("id", application);
const stage = async () => (await owner.from("applications").select("stage").eq("id", application).single()).data!.stage;
const person = { name: "Ravi Kumar", title: "Founder", kind: "founder", profile_url: "https://www.linkedin.com/in/ravi", email: null, source_url: "https://acme.example/about", status: "verified" };
const plan = (over: object = {}) => ({
  detail: { routes: [], summary: "Test", risks: [] }, profile_version: 1, tasks: [{ text: "Apply", kind: "apply", due_on: "2027-01-02" }],
  messages: [{ purpose: "cold_email", channel: "email", contact_id: null, subject: "Hello", body: "I built an API.\nI scaled it.", flags: [{ line: "I scaled it.", reason: "scaled" }], follow_up: { subject: "Re: Hello", body: "Once more.", flags: [], wait_days: 4 } }], ...over,
});
const write = async (body = "Hello there") => (await owner.from("outreach").insert({ application_id: application, channel: "email", purpose: "cold_email", body }).select("id").single()).data!.id as string;
const set = async (id: string, change: object) => (await owner.from("outreach").update(change).eq("id", id).select("*").single());
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

beforeAll(async () => {
  [owner, worker, stranger] = [await signIn("owner", "owner"), await signIn("worker", "worker"), await signIn("stranger")];
});
beforeEach(async () => {
  await clean();
  const job = await start("discover");
  const p = { company: "Acme", title: "Backend Intern", location: "Noida", company_key: companyKey("Acme"), dedupe_key: dedupeKey("Acme", "Backend Intern", "Noida"), role_family: "backend", work_mode: "onsite", employment_type: "internship", ppo: "unknown", vacancy: "open", source_kind: "ats", skills: [], apply_url: "https://acme.example/1", canonical_url: "https://acme.example/1", source_url: "https://acme.example/1" };
  opportunity = (await worker.rpc("record_opportunity", { p_job: job, p })).data.id;
  await finish(job);
  const row = (await owner.from("applications").select("id, opportunities(company_id)").single()).data!;
  application = row.id;
  company = (row.opportunities as unknown as { company_id: string }).company_id;
  await move("shortlisted");
});

describe("messages need your approval", () => {
  it("cannot be marked sent before approval, and changed words need approval again", async () => {
    const id = await write();
    expect((await set(id, { status: "sent" })).error?.message).toBe("wrong_order");
    expect((await set(id, { status: "approved" })).data).toMatchObject({ status: "approved", approved_at: expect.any(String) });
    expect((await set(id, { body: "New words" })).data).toMatchObject({ status: "draft", approved_at: null, edited: true });
    expect((await set(id, { status: "sent" })).error?.message).toBe("wrong_order");
    await set(id, { status: "approved" });
    expect((await set(id, { body: "Swapped in one step", status: "sent" })).data).toMatchObject({ status: "draft", sent_at: null });
    await set(id, { status: "approved" });
    expect((await set(id, { status: "sent" })).data?.sent_at).toBeTruthy();
    expect((await set(id, { body: "Rewriting history" })).error?.message).toBe("already_sent");
  });
  it("refuses blanks, forged dates and forged authorship", async () => {
    const id = await write("Hi [name], hello");
    expect((await set(id, { status: "approved" })).error?.message).toBe("blank_left");
    for (const change of [{ approved_at: "2026-01-01" }, { sent_at: "2026-01-01" }, { author: "claude" }, { flags: [] }]) expect((await set(id, change)).error?.code).toBe("42501");
    expect((await owner.from("outreach").insert({ application_id: application, channel: "email", purpose: "cold_email", body: "x", status: "sent" })).error?.code).toBe("42501");
    expect((await owner.from("outreach").delete().eq("id", id)).error).toBeTruthy();
  });
  it("only the owner can write anything", async () => {
    const id = await write();
    for (const c of [stranger, worker, anon]) {
      expect((await c.from("outreach").insert({ application_id: application, channel: "email", purpose: "cold_email", body: "x" })).error).toBeTruthy();
      expect((await c.from("contacts").insert({ company_id: company, name: "X Y", kind: "employee" })).error).toBeTruthy();
      expect((await c.from("application_tasks").insert({ application_id: application, text: "x" })).error).toBeTruthy();
      expect((await c.from("outreach").update({ status: "approved" }).eq("id", id).select("id")).data ?? []).toEqual([]);
      expect((await c.from("outreach").select("id")).data ?? []).toEqual([]);
    }
  });
});

describe("tracking", () => {
  const planned = async () => {
    const job = await start("strategy");
    expect((await worker.rpc("record_strategy", { p_job: job, p_opportunity: opportunity, p: plan() })).error).toBeNull();
    await finish(job);
    const rows = (await owner.from("outreach").select("*").neq("status", "dismissed")).data!;
    return { first: rows.find((r) => !r.parent_id)!, next: rows.find((r) => r.parent_id)! };
  };
  it("dates the follow-up when you send, and closes it when they reply", async () => {
    const { first, next } = await planned();
    expect(next.due_on).toBeNull();
    await set(next.id, { status: "approved" });
    expect((await set(next.id, { status: "sent" })).error?.message).toBe("first_message_not_sent");
    await set(first.id, { status: "approved" });
    await set(first.id, { status: "sent" });
    expect((await owner.from("outreach").select("due_on").eq("id", next.id).single()).data).toEqual({ due_on: day(4) });
    expect(await stage()).toBe("shortlisted");
    await set(first.id, { status: "replied" });
    expect((await owner.from("outreach").select("status").eq("id", next.id).single()).data).toEqual({ status: "dismissed" });
    expect(await stage()).toBe("response_received");
    const history = (await owner.from("application_events").select("detail, actor").eq("kind", "outreach").order("id")).data!;
    expect(history).toEqual(["Follow-up approved", "Message approved", "Message sent", "Reply received"].map((detail) => ({ detail, actor: "owner" })));
  });
  it("moves an applied job along the board, never backwards", async () => {
    const { first, next } = await planned();
    await move("applied");
    for (const status of ["approved", "sent"]) await set(first.id, { status });
    expect(await stage()).toBe("outreach");
    for (const status of ["approved", "sent"]) await set(next.id, { status });
    expect(await stage()).toBe("follow_up");
    await move("technical_interview");
    await set(first.id, { status: "replied" });
    expect(await stage()).toBe("technical_interview");
  });
  it("undoes a wrong click", async () => {
    const { first, next } = await planned();
    for (const status of ["approved", "sent", "approved"]) expect((await set(first.id, { status })).error).toBeNull();
    expect((await owner.from("outreach").select("sent_at, status").eq("id", first.id).single()).data).toEqual({ sent_at: null, status: "approved" });
    expect((await owner.from("outreach").select("due_on").eq("id", next.id).single()).data).toEqual({ due_on: null });
  });
  it("keeps a warning until its line is gone", async () => {
    const { first } = await planned();
    expect((await set(first.id, { body: "I built an API for class.\nI scaled it." })).data?.flags).toHaveLength(1);
    expect((await set(first.id, { body: "I built an API." })).data?.flags).toEqual([]);
  });
  it("a new plan replaces untouched drafts and steps, and keeps your work", async () => {
    const { first } = await planned();
    await set(first.id, { body: "My own words" });
    await owner.from("application_tasks").update({ done_at: new Date().toISOString() }).eq("text", "Apply");
    await owner.from("application_tasks").insert({ application_id: application, text: "My step" });
    const { first: second } = await planned();
    expect((await owner.from("outreach").select("id, status").is("parent_id", null)).data!.map((r) => r.status)).toEqual(["draft", "draft"]);
    expect(second).toBeTruthy();
    const open = (await owner.from("application_tasks").select("text, done_at").is("dismissed_at", null).order("created_at")).data!;
    expect(open.map((t) => [t.text, !!t.done_at])).toEqual([["Apply", true], ["My step", false], ["Apply", false]]);
    expect((await owner.from("application_events").select("detail").eq("kind", "task").single()).data?.detail).toBe("Done: Apply");
  });
});

describe("the worker's reach", () => {
  it("researches only jobs you shortlisted, and only in the right kind of run", async () => {
    await move("discovered");
    const job = await start("strategy");
    const args = { p_job: job, p_opportunity: opportunity };
    for (const r of [await worker.rpc("plan_contacts", args), await worker.rpc("record_dossier", { ...args, p_dossier: {}, p_people: [] }), await worker.rpc("record_strategy", { ...args, p: plan() })]) expect(r.error?.message).toBe("not_shortlisted");
    await finish(job);
    await move("shortlisted");
    const search = await start("discover");
    expect((await worker.rpc("record_strategy", { ...args, p_job: search, p: plan() })).error?.message).toBe("wrong_job_kind");
    for (const c of [owner, stranger, anon]) expect((await c.rpc("record_dossier", { ...args, p_dossier: {}, p_people: [] })).error).toBeTruthy();
  });
  it("updates people it found, but not the ones you corrected", async () => {
    const job = await start("strategy");
    const save = (over: object) => worker.rpc("record_dossier", { p_job: job, p_opportunity: opportunity, p_dossier: { facts: [] }, p_people: [{ ...person, ...over }] });
    expect((await save({})).error).toBeNull();
    await save({ title: "Co-founder", name: "RAVI KUMAR" });
    expect((await owner.from("contacts").select("title, author").single()).data).toEqual({ title: "Co-founder", author: "claude" });
    await owner.from("contacts").update({ email: "ravi@acme.example" }).eq("company_id", company);
    await save({ title: "Wrong" });
    expect((await owner.from("contacts").select("title, email, author").single()).data).toEqual({ title: "Co-founder", email: "ravi@acme.example", author: "owner" });
    expect((await worker.rpc("plan_contacts", { p_job: job, p_opportunity: opportunity })).data).toEqual([expect.objectContaining({ name: "Ravi Kumar", has_email: true })]);
    expect((await save({ name: "Bad Link", profile_url: "javascript:alert(1)" })).error).toBeTruthy();
    for (const t of ["contacts", "outreach", "strategies", "application_tasks"]) expect((await worker.from(t).select("id")).data).toEqual([]);
  });
  it("stops at twelve plans a day", async () => {
    const rows = Array.from({ length: 12 }, () => ({ ...signJob({ kind: "strategy", params: { opportunity_id: opportunity } }, SIGNING_KEY), status: "succeeded" }));
    expect((await admin.from("agent_jobs").insert(rows)).error).toBeNull();
    expect((await owner.from("agent_jobs").insert(signJob({ kind: "dossier", params: { opportunity_id: opportunity } }, SIGNING_KEY))).error?.message).toBe("daily_plan_limit");
  });
});
