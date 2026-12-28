import { describe, expect, it } from "vitest";
import { buildPreparation, gradeReports, looksLike, performance, prepareClaim, profileSchema, roundName, timeIn, type PrepareClaim, type Seen } from "../src/index.ts";

it.each([
  ["on 3 Jan at 3 pm", "15:00"], ["3:30 p.m. on Friday", "15:30"], ["at 12 am", "00:00"], ["12:15 PM", "12:15"], ["15:45 on 3 Jan", "15:45"], ["09:00", "09:00"],
  ["2:30 - 3:00 pm", "14:30"], ["11 to 12:30 pm", "11:00"], ["10:30-11:30 am", "10:30"], ["between 11:30 am and 12 pm", "11:30"], ["10:30 – 11:15", "10:30"],
  ["on 3 January", null], ["within 5 days", null], ["3 pm PST", null], ["15:00 GMT", null], ["by 31.12.2026", null], ["3 pm IST", "15:00"],
])("reads the time in %j", (said, time) => expect(timeIn(said)).toBe(time));

describe("reports from others", () => {
  const url = "https://stories.example/beacon";
  const report = (over: object = {}) => ({ about: "question" as const, text: "They ask for a rate limiter.", quote: "asked me to design a rate limiter", source_url: url, ...over });
  const seen = (over: Partial<Seen> = {}): Seen => ({ pages: new Map([["https://stories.example/beacon", { text: "Beacon AI interview. They asked me to design a rate limiter.", links: [] }]]), hits: [], ...over });
  const grade = (r: object, s = seen()) => gradeReports({ reports: [report(r)], not_found: [] }, "Beacon AI", s);
  it("are verified on the page, and marked weaker when only a search result shows them", () => {
    expect(grade({}).reports).toMatchObject([{ status: "verified" }]);
    const hits = [{ url, title: "Beacon AI interview", text: "They asked me to design a rate limiter in 45 minutes" }];
    expect(grade({}, seen({ pages: new Map(), hits })).reports).toMatchObject([{ status: "estimated" }]);
  });
  it("lose their quote when only the search tool's own summary has the words", () => {
    const summary = "Beacon AI candidates say an interviewer asked me to design a rate limiter.";
    const hits = [{ url, title: "Beacon AI interviews", text: "", summary }];
    expect(grade({}, seen({ pages: new Map(), hits })).reports).toMatchObject([{ status: "estimated", quote: null }]);
    // The summary covers every result of a search, so a link about another company proves nothing.
    expect(grade({ source_url: "https://other.example/x" }, seen({ pages: new Map(), hits: [{ url: "https://other.example/x", title: "Acme interviews", text: "", summary }] })).reports).toEqual([]);
    expect(grade({ source_url: "https://other.example/x" }, seen({ pages: new Map(), hits })).reports).toEqual([]);
  });
  it("are not verified when they add a figure the page does not have", () => expect(grade({ text: "They ask for a rate limiter in 45 minutes." }).reports).toMatchObject([{ status: "estimated" }]));
  it.each([
    ["an invented quote", { quote: "asked me to reverse a linked list" }, seen()], ["a very short quote", { quote: "rate limiter" }, seen()], ["a page nobody opened", { source_url: "https://other.example/x" }, seen()],
    ["a page about another company", { source_url: "https://stories.example/kite" }, seen({ pages: new Map([["https://stories.example/kite", { text: "Kite interview. They asked me to design a rate limiter.", links: [] }]]) })], ["a script link", { source_url: "javascript:alert(1)" }, seen()],
  ])("are dropped for %s", (_, r, s) => { const g = grade(r, s); expect([g.reports, g.dropped.length]).toEqual([[], 1]); });
});

describe("practice material", () => {
  const profile = profileSchema.parse({ name: "Asha Example", projects: [{ name: "Shortener", stack: "Python", bullets: ["Built a link shortener with 8 endpoints."], ai_assisted: true }], experience: [{ org: "Vayu", role: "Intern", bullets: [] }], skills: [{ group: "Languages", items: ["Python"] }], education: [{ school: "Example Institute", degree: "B.Tech", period: "2023 to 2027" }] });
  const q = (question: string, over: Partial<PrepareClaim["questions"][number]> = {}) => ({ kind: "technical" as const, question, checks: "x", hints: ["Start with the problem"], uses: null, ...over });
  const build = (over: Partial<PrepareClaim>, on: string | null = "2026-12-30") => buildPreparation(prepareClaim.parse({ focus: [{ topic: "APIs", why: "The posting asks for them", level: "strong" }, { topic: "Kafka", why: "Listed", level: "learn" }], questions: [q("a"), q("b"), q("c"), q("d")], ask_them: ["x", "y"], steps: [{ text: "One", days_before: 2 }, { text: "Two", days_before: 1 }], ...over }), profile, { company: "Beacon AI", title: "Backend Intern", skills: ["Kafka"], today: "2026-12-28", on });
  const kept = (line: string) => build({ questions: [q(line), q("b"), q("c"), q("d")] }).questions.some((x) => x.question === line);
  it.each(["Explain your project Shortener in 2 minutes.", "How would you handle 10,000 requests a second?", "Which parts of your Shortener did AI tools write?", "Why does Beacon AI need Kafka?", "How would your project behave with a million users?", "Say that Go, MySQL and Redis are new to you, and connect your backend project.", "Neither is in your profile. Your SQL work gives you a base for MySQL.", "It is on 30 December, so keep your questions and project notes ready.", "Separate your own work from AI-written code in your project.", "Write a 100-word introduction and link your work."])("keeps %j", (line) => expect(kept(line)).toBe(true));
  it.each(["What did you learn from your work at Globex?", "How did your Kafka project handle failures?", "You have built 12 services. Which was hardest?"])("drops %j", (line) => expect(kept(line)).toBe(false));
  it("drops a question whose every hint is a false claim, and names only real projects", () => {
    const [a, b] = build({ questions: [q("a", { hints: ["You have built scalable systems"] }), q("b", { uses: "shortener" }), q("c", { uses: "Other" }), q("d", { uses: "Intern at Vayu" })] }).questions;
    expect([a!.question, a!.uses, b!.uses]).toEqual(["b", "Shortener", null]);
  });
  it("dates steps before the round, never in the past, and not at all without a date", () => {
    const steps = [{ text: "Late", days_before: 9 }, { text: "Eve", days_before: 1 }];
    expect(build({ steps }).tasks).toEqual([{ text: "Late", due_on: "2026-12-28" }, { text: "Eve", due_on: "2026-12-29" }]);
    expect(build({ steps }, null).tasks.map((t) => t.due_on)).toEqual([null, null]);
  });
});

it("counts finished rounds and repeated hard topics", () => {
  const r = (kind: string, result: string, rating: number | null, ...weak_topics: string[]) => ({ kind, result, rating, weak_topics });
  const p = performance([r("technical", "passed", 4, "SQL joins"), r("technical", "not_passed", 2, "sql joins ", "Graphs", "graphs"), r("hr", "waiting", null)]);
  expect(p).toEqual({ done: 3, enough: true, kinds: [{ kind: "technical", done: 2, decided: 2, passed: 1, rating: 3 }, { kind: "hr", done: 1, decided: 0, passed: 0, rating: null }], topics: [["sql joins", 2], ["graphs", 1]] });
  expect(performance([]).enough).toBe(false);
});

it("checks a file's first bytes against its name", () => {
  const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  expect([looksLike("pdf", bytes("%PDF-1.7")), looksLike("png", bytes("\u0089PNG\r\n\u001a\n")), looksLike("jpg", bytes("\u00ff\u00d8\u00ff\u00e0")), looksLike("docx", bytes("PK\u0003\u0004")), looksLike("txt", bytes("Hello"))]).toEqual([true, true, true, true, true]);
  expect([looksLike("pdf", bytes("<html>")), looksLike("png", bytes("%PDF-")), looksLike("txt", bytes("MZ\u0000\u0001"))]).toEqual([false, false, false]);
  expect([roundName({ kind: "hr", name: " " }), roundName({ kind: "hr", name: "Round 3" })]).toEqual(["HR interview", "Round 3"]);
});
