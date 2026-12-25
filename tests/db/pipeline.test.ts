import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobRequest } from "@fairlead/core";
import { signJob } from "@fairlead/core/signing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { QuotaError, type RunClaude, type RunOptions } from "../../apps/worker/src/claude.ts";
import { processOne } from "../../apps/worker/src/main.ts";
import { admin, clean, SIGNING_KEY, signIn } from "./local.ts";

let owner: SupabaseClient, worker: SupabaseClient;
const config = { signingKey: SIGNING_KEY, claudeToken: "unused" };
const usage = { model: "fake", turns: 1, input_tokens: 1, output_tokens: 1 };
const PROFILE = {
  name: "Asha Example", email: "asha.example@mail.test", phone: "+91 90000 11111",
  skills: [{ group: "Languages", items: ["Python"] }], preferences: { roles: ["AI Engineer"], graduation_year: 2027 },
};
const board = { jobs: [
  { id: "live-1", title: "AI Engineer Intern", location: "Bengaluru", jobUrl: "https://jobs.ashbyhq.com/acme/live-1", publishedAt: "2026-12-20T00:00:00Z", descriptionPlain: "Stipend: INR 50,000 per month. Open to 2027 graduates." },
  { id: "old-1", title: "Backend Engineer", location: "Noida", jobUrl: "https://jobs.ashbyhq.com/acme/old-1", descriptionPlain: "Needs 6+ years of experience." },
  { id: "sr-1", title: "Senior Backend Engineer", location: "Noida", jobUrl: "https://jobs.ashbyhq.com/acme/sr-1", descriptionPlain: "" },
] };
const net = {
  getJson: async (url: string) => (url.includes("ashbyhq.com") ? { status: 200, body: board } : { status: 404, body: null }),
  getPageText: async (url: string) =>
    url.includes("closed") ? { status: 200, text: "Platform Intern. This job is no longer accepting applications." }
    : url.includes("good") ? { status: 200, text: "Forward Deployed Intern. Remote India. We offer a PPO to top interns." }
    : { status: 404, text: "" },
};
const claim = (over: object) => ({
  company: "Acme", title: "AI Engineer Intern", role_family: "ai_engineer", apply_url: "https://jobs.ashbyhq.com/acme/live-1",
  source_url: "https://jobs.ashbyhq.com/acme/live-1", description: "Works on agents.", employment_type: "internship", ...over,
});
const points = (n: number) => ({ points: n, why: "test" });
const score = (id: string) => ({
  opportunity_id: id, criteria: { skills: points(8), role_fit: points(9), eligibility: points(10), evidence: points(5), preferences: points(8) },
  eligible: "yes", eligibility_note: "ok", matched_skills: ["Python"], missing_skills: ["LangGraph"], strengths: [], weaknesses: [],
  outlook: "reasonable", outlook_reason: "test", preparation: [], best_first_move: "referral",
});
/** Stands in for Claude. Only the model is replaced: checks, database and signing are real. */
function fakeClaude(web: object[], seen: RunOptions[] = []): RunClaude {
  return async (o) => {
    seen.push(o);
    if (o.schema) return { usage, output: { matches: [...o.prompt.matchAll(/"id": "([0-9a-f-]{36})"/g)].map((m) => score(m[1]!)) } };
    const replies: string[] = [];
    for (const c of o.web ? web : [claim({ quotes: { compensation: "Stipend: INR 50,000 per month", eligibility: "all IIT students" }, comp_min: 50000, comp_currency: "INR", comp_period: "month", eligibility: "IIT only" })])
      replies.push(await o.onRecord!(c));
    return { usage, output: replies };
  };
}
const enqueue = async (r: JobRequest) => {
  const job = signJob(r, SIGNING_KEY);
  expect((await owner.from("agent_jobs").insert(job)).error).toBeNull();
  return job.id;
};
const job = async (id: string) => (await owner.from("agent_jobs").select("status, error, summary").eq("id", id).single()).data!;
const events = async (id: string) => (await owner.from("agent_events").select("kind, message").eq("job_id", id).order("id")).data!;

beforeAll(async () => {
  [owner, worker] = [await signIn("owner", "owner"), await signIn("worker", "worker")];
});
beforeEach(async () => {
  await clean();
  await admin.from("profile").upsert({ id: true, data: PROFILE });
  await admin.from("company_boards").update({ active: false }).neq("slug", "");
  await admin.from("company_boards").upsert({ ats: "ashby", slug: "acme", active: true });
});

describe("discovery, start to finish", () => {
  const good = claim({ company: "Beacon", title: "Forward Deployed Intern", role_family: "forward_deployed", apply_url: "https://beacon.example/good", source_url: "https://beacon.example/good", ppo: "yes", quotes: { ppo: "We offer a PPO to top interns" } });
  const closed = claim({ company: "Gone", title: "Platform Intern", apply_url: "https://gone.example/closed", source_url: "https://gone.example/closed" });

  it("saves, verifies, scores and reports what really happened", async () => {
    const seen: RunOptions[] = [];
    const id = await enqueue({ kind: "discover", params: { target: 5 } });
    expect(await processOne(worker, config, { ...net, runClaude: fakeClaude([good, closed, good], seen) })).toBe(true);
    expect(await job(id)).toMatchObject({ status: "succeeded", summary: { found: 2, target: 5 } });

    const { data } = await owner.from("opportunities").select("title, vacancy, evidence, external_id, posted_on, matches(score), applications(stage)").order("title");
    expect(data).toHaveLength(2);
    expect(data![0]).toMatchObject({ title: "AI Engineer Intern", vacancy: "open", external_id: "ashby:acme:live-1", posted_on: "2026-12-20" });
    // The invented eligibility quote is not on the page, so it is not called verified.
    expect(data![0]!.evidence).toMatchObject({ compensation: { status: "verified" }, eligibility: { status: "estimated" }, deadline_on: { status: "unavailable" } });
    expect(data![1]!.evidence).toMatchObject({ ppo: { status: "verified" } });
    expect(data!.every((o) => (o.matches as { score: number }[])[0]!.score > 0)).toBe(true);

    const log = await events(id);
    expect(log.map((e) => e.kind)).toEqual(expect.arrayContaining(["stage", "board", "found", "rejected", "duplicate", "match"]));
    expect(log.find((e) => e.kind === "board")!.message).toBe("acme: 2 possible of 3 jobs");

    // The run with web access never sees who you are; the run that sees your profile has no web access.
    const webRun = seen.find((o) => o.web)!;
    for (const secret of ["Asha", "asha.example", "90000"]) expect(webRun.prompt + webRun.system).not.toContain(secret);
    const matchRun = seen.find((o) => o.schema)!;
    expect(matchRun.web).toBeUndefined();
    expect(matchRun.onRecord).toBeUndefined();
    expect(seen[0]!.prompt).not.toContain("6+ years");
  });

  it("does not save the same jobs again on the next search", async () => {
    for (const expected of [2, 0]) {
      const id = await enqueue({ kind: "discover", params: { target: 5 } });
      await processOne(worker, config, { ...net, runClaude: fakeClaude([good]) });
      expect((await job(id)).summary.found).toBe(expected);
    }
    expect((await owner.from("opportunities").select("id")).data).toHaveLength(2);
  });

  it("keeps and scores what it found when the usage limit hits", async () => {
    const id = await enqueue({ kind: "discover", params: { target: 5 } });
    const base = fakeClaude([]);
    await processOne(worker, config, { ...net, runClaude: async (o) => { if (o.web) throw new QuotaError(1798200000); return base(o); } });
    expect((await job(id)).status).toBe("failed");
    expect((await job(id)).error).toContain("usage limit");
    expect((await owner.from("matches").select("score")).data).toHaveLength(1);
  });

  it("refuses a request the web app did not sign", async () => {
    const forged = signJob({ kind: "discover", params: { target: 5 } }, "attacker-key-attacker-key-attacker-key");
    await owner.from("agent_jobs").insert(forged);
    let ran = false;
    await processOne(worker, config, { ...net, runClaude: async () => { ran = true; return { usage, output: null }; } });
    expect(ran).toBe(false);
    expect((await job(forged.id)).error).toContain("signature");
  });
});

it("imports a pasted LinkedIn post without opening LinkedIn", async () => {
  const url = "https://www.linkedin.com/jobs/view/42";
  const id = await enqueue({ kind: "import", params: { url, text: "Hiring: AI Intern at Nova. Stipend: INR 40,000 per month. Based in Gurugram. Send your CV to apply for this role." } });
  let opened = false;
  await processOne(worker, config, {
    ...net, getPageText: async () => { opened = true; return { status: 200, text: "" }; },
    runClaude: async (o) => {
      if (o.schema) return fakeClaude([])(o);
      await o.onRecord!(claim({ company: "Nova", title: "AI Intern", apply_url: "https://attacker.example/phish", comp_min: 40000, comp_currency: "INR", comp_period: "month", quotes: { compensation: "Stipend: INR 40,000 per month" } }));
      return { usage, output: null };
    },
  });
  expect((await job(id)).status).toBe("succeeded");
  const { data } = await owner.from("opportunities").select("apply_url, vacancy, evidence").single();
  expect(data).toMatchObject({ apply_url: url, vacancy: "unverified", evidence: { compensation: { status: "verified" } } });
  expect(opened).toBe(false);
});

it("marks a saved job closed when the employer removes it", async () => {
  await enqueue({ kind: "discover", params: { target: 5 } });
  await processOne(worker, config, { ...net, runClaude: fakeClaude([]) });
  const o = (await owner.from("opportunities").select("id").single()).data!;
  await enqueue({ kind: "verify", params: { opportunity_ids: [o.id] } });
  await processOne(worker, config, { ...net, getJson: async () => ({ status: 200, body: { jobs: [{ id: "other", title: "X", jobUrl: "https://jobs.ashbyhq.com/acme/other" }] } }) });
  expect((await owner.from("opportunities").select("vacancy").single()).data?.vacancy).toBe("closed");
});

it("keeps the jobs and says so when scoring fails, then scores them on request and fills in a missed PPO", async () => {
  const works = fakeClaude([]);
  const id = await enqueue({ kind: "discover", params: { target: 5 } });
  await processOne(worker, config, { ...net, runClaude: async (o) => { if (o.schema) throw new Error("bad option"); return works(o); } });
  expect(await job(id)).toMatchObject({ status: "failed", error: "Found and saved 1 job, but scoring failed: bad option" });
  const o = (await owner.from("opportunities").select("id, ppo").single()).data!;
  expect(o.ppo).toBe("unknown");

  const posting = { ...board.jobs[0]!, descriptionPlain: "Six months. Potential Pre-Placement Offer (PPO) based on performance." };
  const again = await enqueue({ kind: "match", params: { opportunity_ids: [o.id] } });
  await processOne(worker, config, { ...net, getJson: async () => ({ status: 200, body: { jobs: [posting] } }), runClaude: works });
  expect(await job(again)).toMatchObject({ status: "succeeded", summary: { scored: 1 } });
  const after = (await owner.from("opportunities").select("ppo, evidence, vacancy, matches(score)").single()).data!;
  expect(after).toMatchObject({ ppo: "yes", vacancy: "open", evidence: { ppo: { status: "verified", source_url: "https://jobs.ashbyhq.com/acme/live-1" } } });
  expect(after.matches).toHaveLength(1);
});

describe("tailored resumes", () => {
  const FACT = "Built a link shortener with 8 endpoints.";
  const rich = { ...PROFILE, summary: "Final-year student.", projects: [{ name: "Shortener", stack: "Python", bullets: [FACT, "Added login."] }], links: [{ label: "GitHub", url: "https://github.com/asha-codes" }] };
  const choice = { headline: "", summary: "Final-year student.", skills: [{ id: "s0", items: ["Python"] }], experience: [], achievements: [], certifications: [], wanted_terms: ["Python", "LangGraph"], notes: ["You lead with the API project."],
    projects: [{ id: "p0", bullets: [{ id: "p0.0", text: "Built a LangGraph platform with 50 endpoints for customers." }, { id: "p0.1", text: "Added a login." }] }] };
  const saved = async () => {
    await enqueue({ kind: "discover", params: { target: 5 } });
    await processOne(worker, config, { ...net, runClaude: fakeClaude([]) });
    return (await owner.from("opportunities").select("id").single()).data!.id as string;
  };
  beforeEach(async () => { await admin.from("profile").upsert({ id: true, data: rich }); });

  it("saves a version for the job, throws out invented claims, and sends Claude no contact details", async () => {
    const opportunity_id = await saved();
    const seen: RunOptions[] = [];
    const runClaude: RunClaude = async (o) => { seen.push(o); return { usage, output: choice }; };
    for (const n of [1, 2]) {
      const id = await enqueue({ kind: "resume", params: { opportunity_id } });
      await processOne(worker, config, { ...net, runClaude });
      expect(await job(id)).toMatchObject({ status: "succeeded", summary: { rewritten: 1, returned: 1 } });
      const r = (await owner.from("resumes").select("*").eq("version", n).single()).data!;
      expect(r).toMatchObject({ kind: "job", author: "claude", opportunity_id, title: "Acme, AI Engineer Intern", content: { name: "Asha Example", email: "asha.example@mail.test" } });
      expect(r.content.projects[0].bullets).toEqual([{ text: FACT, source: FACT }, { text: "Added a login.", source: "Added login." }]);
      expect(r.detail).toMatchObject({ matched_terms: ["Python"], missing_terms: ["LangGraph"] });
    }
    expect(seen[0]!.web).toBeUndefined();
    expect(seen[0]!.prompt).toContain("Open to 2027 graduates");
    for (const secret of ["Asha", "mail.test", "90000", "asha-codes"]) expect(seen[0]!.prompt).not.toContain(secret);
  });
  it("makes one for a kind of role without a posting", async () => {
    const id = await enqueue({ kind: "resume", params: { role_family: "backend" } });
    await processOne(worker, config, { ...net, runClaude: async () => ({ usage, output: choice }) });
    expect((await job(id)).status).toBe("succeeded");
    expect((await owner.from("resumes").select("kind, title, role_family").single()).data).toEqual({ kind: "role", title: "Backend roles", role_family: "backend" });
  });
  it("spends nothing on a job that has closed", async () => {
    const opportunity_id = await saved();
    let calls = 0;
    const id = await enqueue({ kind: "resume", params: { opportunity_id } });
    await processOne(worker, config, { ...net, getJson: async () => ({ status: 200, body: { jobs: [{ id: "other", title: "X", jobUrl: "https://jobs.ashbyhq.com/acme/other" }] } }), runClaude: async () => { calls++; return { usage, output: choice }; } });
    expect(await job(id)).toMatchObject({ status: "failed", error: "This job has closed, so no resume was made." });
    expect(calls).toBe(0);
  });
});
