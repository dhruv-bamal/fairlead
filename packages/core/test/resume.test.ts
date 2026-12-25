import { describe, expect, it } from "vitest";
import { composeResume, profileForTailoring, profileSchema, recommendResume, resumeFileName, resumeFromProfile, resumeText, unsupported, type TailorClaim } from "../src/index.ts";

const API = "Engineered a REST API with 8 endpoints for authentication, link CRUD and public short-code redirects.";
const profile = profileSchema.parse({
  name: "Asha Example", headline: "Final-year Computer Science student", email: "asha@mail.test", phone: "+91 90000 11111", location: "Noida",
  summary: "Final-year student focused on backend development.", links: [{ label: "GitHub", url: "https://github.com/asha-codes" }],
  education: [{ school: "Example University", degree: "B.Tech Computer Science", period: "2023 to 2027", result: "CGPA 7.1" }, { school: "Example School", degree: "Class XII", result: "70%" }],
  skills: [{ group: "Languages", items: ["Python", "TypeScript"] }, { group: "Tools", items: ["Docker (fundamentals)"] }, { group: "Exposure only, no project yet", items: ["RAG concepts"] }],
  projects: [
    { name: "URL Shortener", stack: "TypeScript, PostgreSQL", period: "Sep 2026", bullets: [API, "Implemented JWT authentication with 1-hour expiry."] },
    { name: "Fine Tracker", stack: "Next.js", ai_assisted: true, bullets: ["Directed AI coding agents to build a web app used by a 5-person group."] },
    { name: "TV App", stack: "Android TV", ai_assisted: true, bullets: ["Tested the app on a real device."] },
  ],
  experience: [{ org: "Example Trust", role: "Volunteer", bullets: ["Supported educational sessions."] }],
  achievements: ["1st place in a prompt contest."], certifications: ["SQL (Intermediate)"], preferences: { roles: ["AI Engineer", "Backend Engineer"], graduation_year: 2027 },
});
const claim = (over: Partial<TailorClaim> = {}): TailorClaim => ({
  headline: profile.headline, summary: profile.summary, skills: [{ id: "s0", items: ["TypeScript"] }],
  projects: [{ id: "p0", bullets: [{ id: "p0.0", text: API }] }], experience: [], achievements: [], certifications: [], wanted_terms: [], notes: [], ...over,
});
const bullet = (text: string, over: Partial<TailorClaim> = {}, id = "p0.0") => composeResume(profile, claim({ projects: [{ id: id.split(".")[0]!, bullets: [{ id, text }] }], ...over }));

describe("a rewrite may not add anything", () => {
  it.each([
    ["Built a TypeScript REST API with eight endpoints covering authentication, link CRUD and short-code redirects."],
    ["Designed and engineered 8 REST API endpoints for authentication and link CRUD, backed by PostgreSQL."],
  ])("keeps an honest rewrite: %s", (text) => {
    const { content, detail } = bullet(text);
    expect(detail.returned).toEqual([]);
    expect(content.projects[0]!.bullets[0]).toEqual({ text, source: API });
    expect(detail.rewritten).toBe(1);
  });
  it.each([
    ["a new number", "Engineered a REST API with 12 endpoints for authentication."],
    ["a number in words", "Engineered a REST API with twelve endpoints for authentication."],
    ["a new percentage", "Engineered a REST API with 8 endpoints, cutting latency by 40%."],
    ["a new tool", "Engineered a REST API with 8 endpoints and Redis caching."],
    ["a lowercase word from the posting", "Engineered a REST API with 8 endpoints and langchain agents."],
    ["another project's skill", "Python REST API with 8 endpoints for authentication."],
    ["inflated scale", "Engineered a scalable REST API with 8 endpoints for authentication."],
    ["invented users", "Engineered a REST API with 8 endpoints serving customers."],
    ["leadership", "Led development of a REST API with 8 endpoints."],
  ])("returns to the original for %s", (_, text) => {
    const { content, detail } = bullet(text, { wanted_terms: ["LangChain", "Redis"] });
    expect(content.projects[0]!.bullets[0]).toEqual({ text: API, source: API });
    expect(detail.returned).toHaveLength(1);
    expect(detail.rewritten).toBe(0);
  });
  it("does not let AI help be hidden", () => {
    expect(bullet("Built a web app used by a 5-person group.", {}, "p1.0").detail.returned[0]?.reason).toContain("AI");
    expect(bullet("Tested the app on a real device.", {}, "p2.0").content.projects[0]!.name).toBe("TV App (AI-assisted)");
  });
  it("does not let coursework pass as experience", () => {
    const wants = { wanted_terms: ["RAG"] };
    expect(composeResume(profile, claim({ summary: "Final-year student who builds RAG systems.", ...wants })).content.summary).toBe(profile.summary);
    expect(composeResume(profile, claim({ summary: "Backend student with coursework exposure to RAG concepts.", ...wants })).content.summary).toContain("RAG");
    expect(composeResume(profile, claim({ summary: "Experienced backend engineer." })).content.summary).toBe(profile.summary);
    expect(composeResume(profile, claim({ headline: "AI Engineer at Google" })).content.headline).toBe(profile.headline);
  });
  it("explains itself", () => expect(unsupported("Used Kafka daily", "Used queues daily")).toBe("“Kafka” is not in your profile here"));
});

describe("building the resume", () => {
  it("takes facts from the profile, whatever Claude chose", () => {
    const { content, detail } = composeResume(profile, claim({
      skills: [{ id: "s0", items: ["typescript", "Rust"] }, { id: "s9", items: ["Go"] }, { id: "s2", items: ["RAG concepts"] }],
      projects: [{ id: "p0", bullets: [{ id: "p0.0", text: API }, { id: "p0.0", text: API }, { id: "p1.0", text: "x" }, { id: "p0.99", text: "x" }] }, { id: "p7", bullets: [] }],
      certifications: ["c0", "c0", "c5"], wanted_terms: ["TypeScript", "Kubernetes"],
    }));
    expect(content).toMatchObject({ name: "Asha Example", email: "asha@mail.test", education: [{ result: "CGPA 7.1" }], certifications: ["SQL (Intermediate)"] });
    expect(content.skills).toEqual([{ group: "Languages", items: ["TypeScript"] }, { group: "Coursework and exposure", items: ["RAG concepts"] }]);
    expect(content.projects).toHaveLength(1);
    expect(content.projects[0]!.bullets).toHaveLength(1);
    expect(detail).toMatchObject({ matched_terms: ["TypeScript"], missing_terms: ["Kubernetes"] });
  });
  it("lists the degree only when tailored, says so, and keeps everything in the full version", () => {
    const { content, detail } = composeResume(profile, claim());
    expect(content.education.map((e) => e.degree)).toEqual(["B.Tech Computer Science"]);
    expect(detail.notes.at(-1)).toContain("Class X and XII are left out");
    expect(resumeFromProfile(profile).education).toHaveLength(2);
  });
  it("never leaves out all skills or projects", () => {
    const { content } = composeResume(profile, claim({ skills: [], projects: [] }));
    expect(content.skills).toHaveLength(3);
    expect(content.projects).toHaveLength(3);
  });
  it("copies the whole profile word for word", () => expect(resumeText(resumeFromProfile(profile))).toContain(API));
  it("gives Claude nothing that identifies the person", () => {
    const seen = JSON.stringify(profileForTailoring(profile)).toLowerCase();
    for (const secret of ["asha", "90000", "github", "example university", "example trust", "noida"]) expect(seen).not.toContain(secret);
  });
  it("makes safe file names", () => expect(resumeFileName("Asha Example", "SDE I / Backend (Remote)", "pdf")).toBe("Asha_Example_SDE_I_Backend_Remote_Resume.pdf"));
});

it("recommends the closest resume that is still in use", () => {
  const r = (id: string, over: object) => ({ id, kind: "profile" as const, title: id, version: 1, role_family: null, opportunity_id: null, profile_version: 1, created_at: "2026-12-01", archived_at: null, ...over });
  const job = { id: "j1", role_family: "backend" };
  const all = [r("general", {}), r("role", { kind: "role", role_family: "backend" }), r("old", { kind: "job", opportunity_id: "j1" }), r("new", { kind: "job", opportunity_id: "j1", created_at: "2026-12-02" }), r("other", { kind: "job", opportunity_id: "j2", created_at: "2026-12-09" })];
  expect(recommendResume(all, job)?.resume.id).toBe("new");
  expect(recommendResume(all.filter((x) => x.opportunity_id !== "j1"), job)?.resume.id).toBe("role");
  expect(recommendResume([r("gone", { archived_at: "2026-12-03" })], job)).toBeNull();
});
