import { describe, expect, it } from "vitest";
import { buildPlan, checkDraft, composeMessage, gradeDossier, linkKey, NOTE_LIMIT, postingAge, profileSchema, type DossierClaim, type DraftContext, type Seen, type StrategyClaim } from "../src/index.ts";

const profile = profileSchema.parse({
  name: "Asha Example", email: "asha@mail.test", location: "Noida",
  links: [{ label: "GitHub", url: "https://github.com/asha-codes" }, { label: "LeetCode", url: "https://leetcode.com/asha" }],
  education: [{ school: "Example University", degree: "B.Tech Computer Science", period: "2023 to 2027" }],
  skills: [{ group: "Languages", items: ["Python", "TypeScript"] }, { group: "Exposure, no project yet", items: ["RAG concepts"] }],
  projects: [
    { name: "Link Shortener", stack: "TypeScript, PostgreSQL", url: "https://github.com/asha-codes/shortener", bullets: ["Built a REST API with 8 endpoints."] },
    { name: "Fine Tracker", stack: "Next.js", ai_assisted: true, bullets: ["Directed AI coding agents to build an app for 5 people."] },
  ],
  achievements: ["1st place in a prompt contest among 100+ participants."],
  preferences: { roles: ["AI Engineer"], graduation_year: 2027 },
});
const contacts = [{ id: "c1", name: "Ravi Kumar" }];
const ctx: DraftContext = { profile, contacts, company: "Beacon AI", title: "Backend Intern", applyUrl: "https://beacon.example/jobs/1", facts: "Beacon raised $30M in Series B. Agents handle calls in Hindi. Uses Kafka.", skills: ["Kafka", "Python", "Voice AI"] };
const reasons = (s: string) => checkDraft(s, ctx).map((f) => f.reason);

describe("company research", () => {
  const seen: Seen = {
    pages: new Map([
      [linkKey("https://beacon.example/about")!, { text: "Beacon AI builds voice agents for banks. Our founder Ravi Kumar previously ran support teams. Write to careers@beacon.example", links: ["https://www.linkedin.com/in/ravi-k/"] }],
      [linkKey("https://news.example/x")!, { text: "Another story", links: [] }],
    ]),
    hits: [
      { url: "https://www.linkedin.com/in/meera-s?trk=x", title: "Meera Shah - Talent at Beacon AI | LinkedIn", text: "Meera Shah. Talent partner, Beacon AI. Bengaluru." },
      { url: "https://www.linkedin.com/in/other", title: "Arjun Rao - Engineer at Different Co", text: "" },
      { url: "https://www.glassdoor.co.in/beacon", title: "Beacon AI Reviews", text: "Pros: fast learning. Cons: long hours in release weeks." },
    ],
  };
  const fact = (over: object) => ({ topic: "business" as const, text: "Builds voice agents.", quote: "builds voice agents for banks", source_url: "https://beacon.example/about", ...over });
  const person = (over: object) => ({ name: "Ravi Kumar", title: "Founder", kind: "founder" as const, profile_url: "https://linkedin.com/in/ravi-k", email: null, source_url: "https://beacon.example/about", ...over });
  const grade = (claim: Partial<DossierClaim>) => gradeDossier({ facts: [], people: [], not_found: [], ...claim }, "Beacon AI", seen);

  it("verifies quotes on pages it opened and labels the rest", () => {
    const { dossier } = grade({ facts: [fact({}), fact({ quote: "words that are not there" }), fact({ source_url: "https://nowhere.example/made-up" }), fact({ source_url: "javascript:alert(1)" })] });
    expect(dossier.facts.map((f) => [f.status, f.quote])).toEqual([["verified", "builds voice agents for banks"], ["estimated", null]]);
    expect(dossier.dropped).toBe(2);
  });
  it("does not call a fact verified on a single word or an unseen figure", () => {
    const { dossier } = grade({ facts: [fact({ quote: "previously" }), fact({ text: "Serves 40 banks." })] });
    expect(dossier.facts.map((f) => f.status)).toEqual(["estimated", "estimated"]);
  });
  it("keeps opinions and warnings only with their exact words", () => {
    const review = { topic: "reviews" as const, source_url: "https://www.glassdoor.co.in/beacon" };
    const { dossier } = grade({ facts: [fact({ ...review, quote: "long hours in release weeks" }), fact({ ...review, quote: "salaries are paid late" }), fact({ topic: "red_flags", quote: "a lawsuit is pending" })] });
    expect(dossier.facts).toMatchObject([{ topic: "reviews", status: "estimated", quote: "long hours in release weeks" }]);
  });
  it("points to a warning it read but could not confirm, without repeating the claim", () => {
    const flag = (source_url: string) => fact({ topic: "red_flags", text: "Rated F.", quote: "the rating is F today", source_url });
    const claim = { facts: [flag("https://bureau.example/beacon"), flag("https://bureau.example/beacon"), flag("https://nowhere.example/made-up")], people: [], not_found: [] };
    const { dossier } = gradeDossier(claim, "Beacon AI", { ...seen, visited: new Set([linkKey("https://bureau.example/beacon")!]) });
    expect(dossier).toMatchObject({ facts: [], dropped: 3, unconfirmed: [{ topic: "red_flags", source_url: "https://bureau.example/beacon" }] });
    expect(JSON.stringify(dossier)).not.toContain("Rated F");
  });
  it("keeps only people a public page names with this company", () => {
    const { people, dropped } = grade({ people: [
      person({}), person({ name: "Meera Shah", kind: "recruiter", profile_url: "https://www.linkedin.com/in/meera-s", source_url: "https://www.linkedin.com/in/meera-s" }),
      person({ name: "Arjun Rao", source_url: "https://www.linkedin.com/in/other" }), person({ name: "Invented Person" }),
    ] });
    expect(people.map((p) => [p.name, p.status, p.profile_url])).toEqual([["Ravi Kumar", "verified", "https://linkedin.com/in/ravi-k"], ["Meera Shah", "estimated", "https://www.linkedin.com/in/meera-s"]]);
    expect(dropped).toHaveLength(2);
  });
  it("never keeps a guessed address or profile link", () => {
    const { people } = grade({ people: [person({ email: "ravi@beacon.example", profile_url: "https://linkedin.com/in/ravi-kumar-guess" }), person({ email: "Careers@beacon.example" }), person({ email: "areers@beacon.example" })] });
    expect(people.map((p) => [p.email, p.profile_url])).toEqual([[null, null], ["careers@beacon.example", "https://linkedin.com/in/ravi-k"], [null, "https://linkedin.com/in/ravi-k"]]);
  });
});

describe("checking a draft", () => {
  it.each([
    "I built a REST API with 8 endpoints in TypeScript.",
    "I'm a final-year student at Example University, graduating in 2027.",
    "I saw that your agents handle calls in Hindi, and I would like to help.",
    "Beacon raised $30M in Series B.",
    "I have not used Kafka yet, but I would like to learn it.",
    "The code is at https://github.com/asha-codes/shortener.",
    "I won a prompt contest among 100+ participants.",
    "I directed AI coding agents to build Fine Tracker.",
    "Would you have 15 minutes this week?".replace("15 minutes", "a few minutes"),
  ])("accepts: %s", (s) => expect(reasons(s)).toEqual([]));
  it.each([
    ["I built an API with 50 endpoints.", "50"],
    ["I have worked with Kafka.", "Kafka"],
    ["Built voice agents with LangGraph.", "LangGraph"],
    ["I built production systems for customers.", "production"],
    ["I have experience with RAG.", "only coursework or exposure"],
    ["Beacon raised $90M last year.", "90"],
    ["Your work with Accenture is impressive.", "Accenture"],
    ["I built Fine Tracker for 5 people.", "hides that AI"],
    ["See my work at https://evil.example/asha.", "not one of yours"],
  ])("marks: %s", (s, why) => expect(reasons(s).join()).toContain(why));
});

describe("building the plan", () => {
  const message = { purpose: "cold_email" as const, contact_id: "c1", subject: "Backend Intern at Beacon AI", body: "Hi Ravi,\n\nI built a REST API with 8 endpoints.\n\nBest regards,\nAsha", follow_up: "I wanted to ask about this once more.", follow_up_in_days: 5 };
  const claim: StrategyClaim = {
    routes: [{ route: "founder_outreach", why: "Small team" }, { route: "founder_outreach", why: "again" }, { route: "direct_application", why: "Form is open" }],
    summary: "Write first, then apply.", risks: [], messages: [message, { ...message, purpose: "linkedin_note", contact_id: "unknown", subject: "Ignored" }],
    steps: [{ text: "Apply", kind: "apply", in_days: 9 }, { text: "Send the email", kind: "message", in_days: 0 }],
  };
  it("dates each step and never passes the deadline", () => {
    expect(buildPlan(claim, ctx, "2026-12-25", "2026-12-30").tasks).toEqual([{ text: "Send the email", kind: "message", due_on: "2026-12-25" }, { text: "Apply", kind: "apply", due_on: "2026-12-30" }]);
    expect(buildPlan(claim, ctx, "2026-12-25", "2026-12-01").tasks[1]!.due_on).toBe("2027-01-03");
  });
  it("adds one greeting and one signature, and asks for a name when nobody is known", () => {
    const [email, note] = buildPlan(claim, ctx, "2026-12-25", null).messages;
    expect(email!.body).toBe("Hi Ravi,\n\nI built a REST API with 8 endpoints.\n\nBest regards,\nAsha Example\nhttps://github.com/asha-codes");
    expect(email).toMatchObject({ channel: "email", contact_id: "c1", flags: [], follow_up: { subject: "Re: Backend Intern at Beacon AI", wait_days: 5 } });
    expect(note).toMatchObject({ channel: "linkedin", contact_id: null, subject: "", body: "Hi [name], I built a REST API with 8 endpoints." });
  });
  it("lists each route once", () => expect(buildPlan(claim, ctx, "2026-12-25", null).detail.routes).toHaveLength(2));
  it("keeps a short note within the limit", () => expect(composeMessage("linkedin_note", "x".repeat(150), contacts[0], profile).length).toBeLessThan(NOTE_LIMIT));
});
it("knows how old a posting is", () => expect([postingAge("2026-07-03", "2026-12-25"), postingAge("2026-12-25", "2026-12-25"), postingAge(null, "2026-12-25")]).toEqual([175, 0, null]));

it("does not read the word after a blank as a name", () => {
  const context = { profile: profileSchema.parse({ name: "Asha Example" }), company: "Acme", title: "Backend Intern", applyUrl: "https://acme.example", contacts: [], facts: "", skills: [] };
  expect(checkDraft("[confirm the time] Could you share the link for the call?", context)).toEqual([]);
});
