import type { SupabaseClient } from "@supabase/supabase-js";
import { companyKey, dedupeKey, dossierClaim, prepareClaim, reportsClaim, type PrepareClaim } from "@fairlead/core";
import { signJob } from "@fairlead/core/signing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RunOptions } from "../../apps/worker/src/claude.ts";
import { processOne } from "../../apps/worker/src/main.ts";
import { admin, anon, clean, SIGNING_KEY, signIn } from "./local.ts";

let owner: SupabaseClient, worker: SupabaseClient, stranger: SupabaseClient;
let application: string, opportunity: string;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const usage = { model: "fake", turns: 1, input_tokens: 1, output_tokens: 1 };
const PROFILE = { name: "Asha Example", email: "asha@mail.test", phone: "+91 90000 00000", links: [{ label: "GitHub", url: "https://github.com/asha-codes" }], projects: [{ name: "Shortener", stack: "Python", bullets: ["Built a link shortener with 8 endpoints."] }], skills: [{ group: "Languages", items: ["Python"] }], preferences: { roles: ["Backend Engineer"], graduation_year: 2027 } };
const add = async (over: object = {}) => {
  const { data, error } = await owner.from("interviews").insert({ application_id: application, kind: "technical", on_date: day(5), at_time: "15:30", ...over }).select("id").single();
  expect(error).toBeNull();
  return data!.id as string;
};
const change = (id: string, over: object, as = owner) => as.from("interviews").update(over).eq("id", id).select("*").single();
const stage = async () => (await owner.from("applications").select("stage").single()).data!.stage;
const history = async () => (await owner.from("application_events").select("detail, actor").eq("kind", "interview").order("id")).data!.map((e) => `${e.actor}: ${e.detail}`);
const steps = async () => (await owner.from("application_tasks").select("text, due_on, done_at, author, interview_id").is("dismissed_at", null).order("due_on")).data!;

const EXPERIENCE = "https://stories.example/acme-interview";
const page = "My Acme interview. The first round was a two hour coding test. Then they asked me to design a rate limiter.";
const reports = { reports: [
  { about: "process", text: "The first round was a coding test of two hours.", quote: "The first round was a two hour coding test", source_url: EXPERIENCE },
  { about: "question", text: "They ask about blockchains.", quote: "They always ask about blockchains", source_url: EXPERIENCE },
], not_found: ["Length of the final round"] };
const practice = (over: Partial<PrepareClaim> = {}): PrepareClaim => ({
  focus: [{ topic: "API design", why: "The posting asks for it", level: "strong" }, { topic: "Kafka", why: "The posting lists it", level: "learn" }],
  questions: [
    { kind: "technical", question: "Explain your Shortener in two minutes.", checks: "Ownership", hints: ["Start with the 8 endpoints"], uses: "Shortener" },
    { kind: "technical", question: "How would you design a queue?", checks: "Trade-offs", hints: ["Say what happens on failure"], uses: "Another project" },
    { kind: "behavioral", question: "What did you learn from your work at Globex?", checks: "Reflection", hints: ["Be specific"], uses: null },
    { kind: "company", question: "Why do you want to join Acme?", checks: "Interest", hints: ["You have built systems for 5,000 customers", "Name one thing about the role"], uses: null },
  ],
  ask_them: ["What does the first month look like?", "How is code reviewed?"],
  steps: [{ text: "Explain Shortener out loud", days_before: 1 }, { text: "Read about queues", days_before: 9 }], ...over,
});
const prepare = async (interview: string, { claim = practice(), posting = "Backend Intern. We use Python and Kafka. Apply now.", fail }: { claim?: PrepareClaim; posting?: string; fail?: "web" } = {}) => {
  const seen: RunOptions[] = [];
  const job = signJob({ kind: "prepare", params: { interview_id: interview } }, SIGNING_KEY);
  expect((await owner.from("agent_jobs").insert(job)).error).toBeNull();
  await processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "x" }, {
    getJson: async () => ({ status: 404, body: null }), getPageText: async (url) => ({ status: 200, text: url === EXPERIENCE ? page : posting }),
    runClaude: async (o) => {
      seen.push(o);
      if (o.web && fail) throw new Error("search is down");
      return { usage, output: o.schema === dossierClaim ? { facts: [], people: [], not_found: [] } : o.schema === reportsClaim ? reports : claim };
    },
  });
  const { data } = await owner.from("agent_jobs").select("status, error, summary").eq("id", job.id).single();
  const { data: saved } = await owner.from("preparations").select("detail, profile_version").eq("interview_id", interview).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return { ...data!, seen, detail: saved?.detail, writing: seen.find((o) => o.schema === prepareClaim) };
};

beforeAll(async () => {
  [owner, worker, stranger] = [await signIn("owner", "owner"), await signIn("worker", "worker"), await signIn("stranger")];
  await admin.from("profile").upsert({ id: true, data: PROFILE });
});
beforeEach(async () => {
  await clean();
  const job = signJob({ kind: "discover", params: { target: 1 } }, SIGNING_KEY);
  await owner.from("agent_jobs").insert(job);
  await worker.rpc("claim_job");
  const p = { company: "Acme", company_website: "https://acme.example", title: "Backend Intern", location: "Noida", company_key: companyKey("Acme"), dedupe_key: dedupeKey("Acme", "Backend Intern", "Noida"), role_family: "backend", work_mode: "onsite", employment_type: "internship", ppo: "unknown", vacancy: "open", source_kind: "ats", skills: ["Kafka"], apply_url: "https://acme.example/1", canonical_url: "https://acme.example/1", source_url: "https://acme.example/1" };
  opportunity = (await worker.rpc("record_opportunity", { p_job: job.id, p })).data.id;
  await worker.rpc("finish_job", { p_job: job.id, p_ok: true, p_error: null, p_summary: {} });
  application = (await owner.from("applications").select("id").single()).data!.id;
});

describe("rounds", () => {
  it("move the job forwards only, and keep a history", async () => {
    const first = await add();
    expect(await stage()).toBe("technical_interview");
    await add({ kind: "assessment", name: "Coding test", on_date: null, at_time: null });
    expect(await stage()).toBe("technical_interview");
    await change(first, { on_date: "2027-02-03", at_time: "09:05" });
    await change(first, { notes: "Nothing to log" });
    expect((await change(first, { status: "done", result: "passed" })).error).toBeNull();
    expect(await history()).toEqual([expect.stringMatching(/^owner: Technical interview added, \d+ \w+, 3:30 pm$/), "owner: Coding test added, no date yet", "owner: Technical interview moved to 3 Feb, 9:05 am", "owner: Technical interview: passed"]);
  });
  it("need a date for a time and a result when done, and lose the result when planned again", async () => {
    expect((await owner.from("interviews").insert({ application_id: application, kind: "hr", at_time: "10:00" })).error).toBeTruthy();
    const id = await add();
    expect((await change(id, { status: "done" })).error).toBeTruthy();
    expect((await change(id, { status: "done", result: "waiting", rating: 6 })).error).toBeTruthy();
    await change(id, { status: "done", result: "not_passed", rating: 2, weak_topics: ["SQL joins"], to_improve: "Slow down" });
    expect((await change(id, { status: "planned" })).data).toMatchObject({ status: "planned", result: null, to_improve: "Slow down" });
  });
  it("can be changed only by you, and never deleted or forged", async () => {
    const id = await add();
    for (const c of [stranger, worker, anon]) {
      expect((await c.from("interviews").insert({ application_id: application, kind: "hr" })).error).toBeTruthy();
      expect((await c.from("interviews").update({ notes: "x" }).eq("id", id).select("id")).data ?? []).toEqual([]);
      expect((await c.from("interviews").select("id")).data ?? []).toEqual([]);
      expect((await c.rpc("prepare_context", { p_job: crypto.randomUUID(), p_interview: id })).error).toBeTruthy();
    }
    for (const over of [{ email_id: crypto.randomUUID() }, { application_id: application }, { created_at: "2020-01-01" }]) expect((await change(id, over)).error?.code).toBe("42501");
    expect((await owner.from("interviews").delete().eq("id", id)).error).toBeTruthy();
    expect((await owner.from("preparations").insert({ interview_id: id, detail: {}, profile_version: 1 })).error?.code).toBe("42501");
  });
});

describe("preparation", () => {
  it("tells the web nothing about you, and keeps reports apart from practice", async () => {
    const r = await prepare(await add({ name: "Call with Rohit", notes: "SECRET-NOTE about pay" }));
    expect(r).toMatchObject({ status: "succeeded", summary: { questions: 3, steps: 2, reports: 1 } });
    const web = r.seen.filter((o) => o.web);
    expect(web).toHaveLength(2);
    for (const o of web) {
      expect(o.prompt).not.toMatch(/Asha|Shortener|Rohit|SECRET|2027/);
      expect(o.secrets).toContain("asha example");
    }
    expect([r.writing!.web, r.writing!.onRecord]).toEqual([undefined, undefined]);
    expect(r.writing!.prompt).toContain("SECRET-NOTE");
    expect(r.writing!.prompt).not.toMatch(/Asha|asha@mail|90000/);
    expect(r.detail.reports).toEqual([expect.objectContaining({ about: "process", status: "verified", source_url: EXPERIENCE })]);
    // Employers, numbers and projects that are not in the profile are gone.
    expect(r.detail.questions.map((q: { question: string; uses: string | null; hints: string[] }) => [q.question.slice(0, 11), q.uses, q.hints.length])).toEqual([["Explain you", "Shortener", 1], ["How would y", null, 1], ["Why do you ", null, 1]]);
    expect(await steps()).toMatchObject([{ text: "Read about queues", due_on: day(0), author: "claude" }, { text: "Explain Shortener out loud", due_on: day(4) }]);
  });
  it("works after the posting has closed, without a posting, and when research fails", async () => {
    const id = await add();
    const closed = await prepare(id, { posting: "This position is no longer accepting applications." });
    expect([closed.status, closed.detail.posting]).toEqual(["succeeded", false]);
    await admin.from("companies").update({ dossier: null, dossier_at: null }).neq("name", "");
    expect((await prepare(id, { fail: "web" })).detail).toMatchObject({ researched: false, reports: [] });
    await admin.from("opportunities").update({ source_kind: "email", apply_url: null, canonical_url: null }).eq("id", opportunity);
    expect((await prepare(id)).status).toBe("succeeded");
  });
  it("replaces only its own open steps, and a new application plan leaves them alone", async () => {
    const id = await add();
    await prepare(id);
    await owner.from("application_tasks").update({ done_at: new Date().toISOString() }).eq("text", "Read about queues");
    await owner.from("application_tasks").insert({ application_id: application, interview_id: id, text: "My own step", due_on: day(2) });
    await prepare(id, { claim: practice({ steps: [{ text: "Fresh step", days_before: 2 }, { text: "Second step", days_before: 1 }] }) });
    expect((await steps()).map((s) => s.text)).toEqual(["Read about queues", "My own step", "Fresh step", "Second step"]);
    const job = signJob({ kind: "strategy", params: { opportunity_id: opportunity } }, SIGNING_KEY);
    await owner.from("agent_jobs").insert(job);
    await worker.rpc("claim_job");
    expect((await worker.rpc("record_strategy", { p_job: job.id, p_opportunity: opportunity, p: { detail: {}, profile_version: 1, tasks: [], messages: [] } })).error).toBeNull();
    expect(await steps()).toHaveLength(4);
    await worker.rpc("finish_job", { p_job: job.id, p_ok: true, p_error: null, p_summary: {} });
    // Finishing the round clears what Claude still wanted you to do.
    await change(id, { status: "done", result: "waiting" });
    expect((await steps()).map((s) => s.text)).toEqual(["Read about queues", "My own step"]);
    expect((await prepare(id)).error).toBe("This round is finished or cancelled, so there is nothing to prepare.");
  });
  it("learns from how earlier rounds went", async () => {
    await change(await add({ kind: "assessment", name: "Coding test" }), { status: "done", result: "passed", asked: "Two graph problems", weak_topics: ["Graphs ", "SQL joins"] });
    const r = await prepare(await add());
    expect(r.writing!.prompt).toMatch(/"graphs",\s+"sql joins"/);
    expect(r.writing!.prompt).toContain("Two graph problems");
  });
  it("cannot be written by another kind of job, and counts towards the daily limit", async () => {
    const id = await add();
    const job = signJob({ kind: "strategy", params: { opportunity_id: opportunity } }, SIGNING_KEY);
    await owner.from("agent_jobs").insert(job);
    await worker.rpc("claim_job");
    expect((await worker.rpc("record_preparation", { p_job: job.id, p_interview: id, p: { detail: {}, profile_version: 1, tasks: [] } })).error?.message).toBe("wrong_job_kind");
    for (let i = 0; i < 11; i++) expect((await owner.from("agent_jobs").insert(signJob({ kind: "prepare", params: { interview_id: id } }, SIGNING_KEY))).error).toBeNull();
    expect((await owner.from("agent_jobs").insert(signJob({ kind: "prepare", params: { interview_id: id } }, SIGNING_KEY))).error?.message).toContain("daily_plan_limit");
  });
});

it("puts rounds in the daily reminder", async () => {
  await add({ on_date: day(1), at_time: "15:30" });
  await add({ kind: "hr", on_date: day(-1), at_time: null });
  await add({ kind: "assessment", on_date: day(4), at_time: null });
  await owner.from("agent_jobs").insert(signJob({ kind: "daily", params: {} }, SIGNING_KEY));
  const { data } = await worker.rpc("claim_job");
  const items = (await worker.rpc("daily_items", { p_job: data[0].id })).data;
  expect(items.steps.map((s: { text: string; kind: string; on: string }) => [s.text, s.kind, s.on])).toEqual([["Write down how it went: hr interview", "other", day(-1)], ["Technical interview at 3:30 pm", "interview", day(1)]]);
});

it("keeps the name of a deleted document in the history", async () => {
  const file = { application_id: application, kind: "offer", title: "Offer letter", file_path: `${crypto.randomUUID()}.pdf`, file_name: "offer.pdf", bytes: 12 };
  for (const c of [stranger, worker, anon]) expect((await c.from("documents").insert(file)).error).toBeTruthy();
  expect((await owner.from("documents").insert({ ...file, file_path: "../resumes/x.pdf" })).error).toBeTruthy();
  const { data } = await owner.from("documents").insert(file).select("id").single();
  await stranger.from("documents").delete().eq("id", data!.id);
  expect((await owner.from("documents").select("id")).data).toHaveLength(1);
  expect((await owner.from("documents").delete().eq("id", data!.id)).error).toBeNull();
  expect((await owner.from("application_events").select("detail").eq("kind", "document").order("id")).data).toEqual([{ detail: "Document added: Offer letter" }, { detail: "Document deleted: Offer letter" }]);
});
