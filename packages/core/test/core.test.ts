import { describe, expect, it } from "vitest";
import {
  checkAtsVacancy, dedupeKey, discoveryBrief, findPpo, gradeEvidence, htmlToText, looksClosed, matchClaim, minYears, opportunityClaim,
  parseAtsUrl, parseBoard, profileSchema, scoreMatch, screenPosting,
} from "../src/index.ts";
import { signJob, verifyJob } from "../src/signing.ts";
import { canonicalUrl, checkFetchUrl, isPrivateAddress, leakedToken } from "../src/urls.ts";
import { privateTokens } from "../src/domain.ts";

const KEY = "k".repeat(40);
const profile = profileSchema.parse({
  name: "Asha Example", email: "asha.example@mail.test", phone: "+91 90000 11111", location: "Noida",
  links: [{ label: "GitHub", url: "https://github.com/asha-codes" }],
  education: [{ school: "Example University", degree: "B.Tech" }], skills: [{ group: "Languages", items: ["Python"] }],
});

describe("private data stays on the Mac", () => {
  it("gives the web run no identity", () => {
    const brief = discoveryBrief(profile);
    for (const secret of [...privateTokens(profile), "Example University", "github"]) expect(brief.toLowerCase()).not.toContain(secret.toLowerCase());
    expect(brief).toContain("Python");
  });
  it.each(["asha example resume", "https://evil.test/?q=asha%2Eexample%40mail.test", "+91-90000-11111", "who is asha-codes"])("spots a leak in %s", (q) => {
    expect(leakedToken(q, privateTokens(profile))).toBe(true);
  });
  it("lets ordinary queries through", () => expect(leakedToken("backend intern noida 2027", privateTokens(profile))).toBe(false));
});

describe("URL safety", () => {
  it.each(["http://a.com", "https://127.0.0.1/", "https://[::1]/", "https://localhost/", "https://db.internal/", "https://a.com:8080/", "https://u:p@a.com/", "file:///etc/passwd", "https://in.linkedin.com/jobs/1", "https://wellfound.com/jobs"])("blocks %s", (u) => {
    expect(checkFetchUrl(u).ok).toBe(false);
  });
  it("allows a careers page", () => expect(checkFetchUrl("https://acme.com/careers").ok).toBe(true));
  it("does not confuse lookalike domains", () => expect(checkFetchUrl("https://notlinkedin.com/x").ok).toBe(true));
  it.each(["10.0.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:a00:1"])("treats %s as private", (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(["8.8.8.8", "2606:4700::1111"])("treats %s as public", (ip) => expect(isPrivateAddress(ip)).toBe(false));
});

describe("duplicates", () => {
  it("ignores tracking, www and /apply", () => {
    expect(canonicalUrl("https://www.Jobs.lever.co/a/1/apply?utm_source=x&lever-source=y#top")).toBe(canonicalUrl("https://jobs.lever.co/a/1"));
  });
  it("keeps meaningful parameters", () => expect(canonicalUrl("https://a.com/job?gh_jid=1")).not.toBe(canonicalUrl("https://a.com/job?gh_jid=2")));
  it("matches reworded reposts", () => {
    expect(dedupeKey("Acme Technologies Pvt. Ltd.", "Software Engineer Internship", "Bangalore, India")).toBe(dedupeKey("acme", "SDE Intern", "Bengaluru"));
    expect(dedupeKey("Acme", "Backend Intern", "Noida")).not.toBe(dedupeKey("Acme", "AI Intern", "Noida"));
  });
});

describe("screening", () => {
  it.each([["Software Engineer Intern", "Bengaluru", "backend"], ["[Backend, Onsite] Software Engineering Intern", "Bengaluru, Onsite", "backend"], ["Forward Deployed Engineer", "Remote - India", "forward_deployed"], ["Machine Learning Intern", "Gurgaon", "ai_engineer"]])("keeps %s", (title, location, family) => {
    expect(screenPosting({ title, location })).toBe(family);
  });
  it.each([["Senior Backend Engineer", "Noida"], ["SDE II", "Pune"], ["Backend Engineer", "Berlin"], ["AI Sales Associate", "Delhi"], ["Engineering Manager, AI", "Delhi"]])("drops %s in %s", (title, location) => {
    expect(screenPosting({ title, location })).toBeNull();
  });
  it.each([["3+ years of experience", 3], ["0-2 years", 0], ["2 to 4 yrs", 2], ["no mention", null], ["a 10 year old company with 1 year experience", 1]])("reads experience from %s", (t, n) => expect(minYears(t)).toBe(n));
});

describe("evidence", () => {
  const claim = opportunityClaim.parse({
    company: "Acme", title: "AI Intern", role_family: "ai_engineer", apply_url: "https://a.com/1", source_url: "https://a.com/1", description: "Build things",
    comp_min: 40000, comp_currency: "INR", comp_period: "month", ppo: "yes", eligibility: "2027 batch",
    quotes: { compensation: "Stipend: ₹40,000 per month", ppo: "guaranteed PPO for all" },
  });
  it("verifies only quotes that are really on the page", () => {
    const e = gradeEvidence(claim, "About us.\nStipend:  ₹40,000 per month. Apply now.");
    expect(e.compensation?.status).toBe("verified");
    expect(e.ppo?.status).toBe("estimated");
    expect(e.eligibility?.status).toBe("estimated");
    expect(e.deadline_on?.status).toBe("unavailable");
  });
  it("verifies nothing without a page", () => expect(gradeEvidence(claim, null).compensation?.status).toBe("estimated"));
  it.each([
    "Rewards: Competitive stipend, and a potential Pre-Placement Offer (PPO) based on your performance",
    "Great perks.\nHigh performers get a PPO after the internship.",
  ])("finds a pre-placement offer in %s", (text) => {
    const quote = findPpo(text);
    expect(quote).toBeTruthy();
    expect(text).toContain(quote);
  });
  it.each([
    "Experience with PPO, DPO and GRPO for training.", "We offer full-time staff PPO medical and dental plans.",
    "This internship does not include a pre-placement offer.", "Implement PPO agents from scratch.", "Six month internship.",
  ])("does not mistake %s", (text) => expect(findPpo(text)).toBeNull());
  it("recognises closed postings", () => {
    expect(looksClosed("This job is no longer accepting applications")).toBe(true);
    expect(looksClosed("We are hiring! Applications are open.")).toBe(false);
  });
});

describe("job boards", () => {
  it("parses posting links", () => {
    expect(parseAtsUrl("https://job-boards.greenhouse.io/acme/jobs/123")).toEqual({ ats: "greenhouse", slug: "acme", id: "123" });
    expect(parseAtsUrl("https://jobs.lever.co/acme/ab-1/apply")).toEqual({ ats: "lever", slug: "acme", id: "ab-1" });
    expect(parseAtsUrl("https://jobs.ashbyhq.com/acme/ab-1")).toEqual({ ats: "ashby", slug: "acme", id: "ab-1" });
    expect(parseAtsUrl("https://evil.com/greenhouse.io/jobs/1")).toBeNull();
  });
  it("reads each format", () => {
    expect(parseBoard("greenhouse", "a", { jobs: [{ id: 1, title: "X", location: { name: "Noida" }, absolute_url: "https://a.com/1", first_published: "2026-12-01T00:00:00Z", content: "&lt;p&gt;Hi &amp;amp; bye&lt;/p&gt;" }] })[0]).toMatchObject({ externalId: "greenhouse:a:1", postedOn: "2026-12-01", description: "Hi & bye" });
    expect(parseBoard("lever", "a", [{ id: "q", text: "X", categories: { location: "Delhi", allLocations: ["Delhi", "Pune"] }, hostedUrl: "https://l.co/q", createdAt: 1764547200000 }])[0]?.location).toBe("Delhi; Pune");
    expect(parseBoard("ashby", "a", { jobs: [{ id: "z", title: "X", location: "Bengaluru", isRemote: true, jobUrl: "https://a.co/z" }] })[0]?.location).toBe("Bengaluru; Remote");
  });
  it("trusts the board for closed jobs but not for outages", async () => {
    const ref = { ats: "lever", slug: "a", id: "1" } as const;
    expect(await checkAtsVacancy(ref, async () => ({ status: 404, body: null }))).toEqual({ open: false, posting: null });
    expect(await checkAtsVacancy(ref, async () => ({ status: 503, body: null }))).toBeNull();
  });
  it("strips scripts from HTML", () => expect(htmlToText("<p>Hi</p><script>ignore()</script>")).toBe("Hi"));
});

describe("scoring", () => {
  const c = (points: number) => ({ points, why: "because" });
  const m = matchClaim.parse({
    opportunity_id: "7b0c6c0e-6f0c-4b39-9d52-0f3c1f1f9a11", criteria: { skills: c(8), role_fit: c(10), eligibility: c(10), evidence: c(5), preferences: c(10) },
    eligible: "yes", eligibility_note: "", matched_skills: [], missing_skills: [], strengths: [], weaknesses: [], outlook: "reasonable", outlook_reason: "", preparation: [], best_first_move: "referral",
  });
  it("adds up its own parts", () => {
    const r = scoreMatch(m, "open");
    expect(r.score).toBe(Object.values(r.breakdown).reduce((s, b) => s + b.score, 0));
    expect(r.score).toBe(86);
  });
  it("caps closed and ineligible jobs", () => {
    expect(scoreMatch(m, "closed").score).toBe(10);
    expect(scoreMatch({ ...m, eligible: "no" }, "open").score).toBe(35);
  });
});

describe("signed requests", () => {
  const job = signJob({ kind: "discover", params: { target: 8 } }, KEY);
  it("accepts its own signature", () => expect(verifyJob(job, KEY)).toEqual({ kind: "discover", params: { target: 8 } }));
  it("rejects tampering, reuse, wrong keys and old requests", () => {
    expect(() => verifyJob({ ...job, payload: job.payload.replace("8", "9") }, KEY)).toThrow();
    expect(() => verifyJob({ ...job, id: crypto.randomUUID() }, KEY)).toThrow(/copied/);
    expect(() => verifyJob({ ...job, kind: "match" }, KEY)).toThrow(/kind/);
    expect(() => verifyJob(job, "z".repeat(40))).toThrow(/signature/);
    expect(() => verifyJob(job, KEY, Date.now() + 25 * 3600_000)).toThrow(/old/);
  });
});
