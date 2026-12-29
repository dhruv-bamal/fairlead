import { describe, expect, it } from "vitest";
import { analyse, compare, journey, rate, skillGaps, weekOf, type Group, type HistoryJob, type Stage } from "../src/index.ts";

// A Wednesday, 12:00 in India.
const NOW = Date.parse("2026-12-30T06:30:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
/** moves are [stage, days ago]. */
const job = (moves: [Stage, number][], over: Partial<HistoryJob> = {}): HistoryJob => ({
  company: "Acme", title: "Backend Intern", role: "backend", found_at: ago(40), applied_at: moves.find(([s]) => s === "applied") ? ago(moves.find(([s]) => s === "applied")![1]) : null,
  stage: moves.at(-1)?.[0] ?? "discovered", moves: moves.map(([to, d]) => ({ to, at: ago(d) })), score: 70, missing: [], resume: null, messaged: false, planned: false, ...over,
});
const many = (n: number, moves: [Stage, number][], over: Partial<HistoryJob> = {}) => Array.from({ length: n }, () => job(moves, over));

describe("how far a job got", () => {
  it("keeps what was reached before a rejection", () => {
    const j = journey(job([["shortlisted", 30], ["applied", 29], ["technical_interview", 20], ["rejected", 10]]));
    expect(j).toMatchObject({ level: 4, ended: { how: "rejected", at: ago(10) } });
    expect(j.reached).toEqual([ago(40), ago(30), ago(29), ago(20), ago(20), null]);
  });
  it("does not count a slip that was moved back", () => {
    expect(journey(job([["applied", 9], ["offer_received", 8], ["applied", 8]])).level).toBe(2);
    expect(journey(job([["applied", 9], ["rejected", 8], ["applied", 7]])).ended).toBeNull();
    expect(journey(job([["technical_interview", 9], ["discovered", 8]])).level).toBe(0);
  });
  it("uses the real day of applying, and the current stage when history is missing", () => {
    expect(journey({ stage: "applied", found_at: ago(1), applied_at: ago(20), moves: [] })).toMatchObject({ level: 2, reached: [ago(20), ago(20), ago(20), null, null, null] });
  });
  it("an accepted or declined offer is an offer", () => { for (const s of ["negotiation", "offer_accepted", "offer_declined"] as const) expect(journey(job([["applied", 9], [s, 1]])).level).toBe(5); });
});

it("a share comes with an honest range", () => {
  const r = rate(3, 12);
  expect([r.enough, r.share, r.low.toFixed(2), r.high.toFixed(2)]).toEqual([true, 0.25, "0.09", "0.53"]);
  expect(rate(0, 0)).toMatchObject({ enough: false, low: 0, high: 1 });
  expect(rate(9, 9).enough).toBe(false);
});

describe("comparing groups", () => {
  const g = (name: string, hits: number, of: number): Group => ({ key: name, name, applied: of, replies: rate(hits, of), interviews: 0, rejected: 0 });
  it.each([
    ["few", [g("a", 5, 9), g("b", 0, 40)]], ["same", [g("a", 4, 12), g("b", 2, 12)]], ["differs", [g("a", 15, 20), g("b", 2, 25)]], ["few", [g("a", 5, 50)]], ["few", []],
  ] as const)("%s", (state, groups) => expect(compare([...groups]).state).toBe(state));
});

it("counts close wordings of one gap together, once for each job", () => {
  const { scored, gaps } = skillGaps([{ missing: ["Hands-on RAG", "Vector databases"] }, { missing: ["RAG pipeline implementation", "Kubernetes, Terraform"] }, { missing: ["AWS", "Hindi"] }, { missing: [] }, { missing: null }]);
  expect(scored).toBe(4);
  expect(gaps).toEqual([{ topic: "Cloud and deployment", jobs: 2, words: ["Kubernetes, Terraform", "AWS"] }, { topic: "RAG and search", jobs: 2, words: ["Hands-on RAG", "Vector databases", "RAG pipeline implementation"] }]);
});

it("weeks start on Monday in India", () => {
  expect(weekOf("2026-12-27T18:29:00Z")).toBe("2026-12-21");
  expect(weekOf("2026-12-27T18:31:00Z")).toBe("2026-12-28");
});

describe("the whole picture", () => {
  it("is all zeros without data, and says nothing", () => {
    const a = analyse([], NOW);
    expect(a.totals).toEqual({ found: 0, applied: 0, answers: 0, rejections: 0, interviews: 0, offers: 0, withdrawn: 0 });
    expect([a.insights, a.roles, a.trend.length, a.rejections.days, a.rates.positive.enough]).toEqual([[], [], 8, null, false]);
  });
  it("adds up", () => {
    const a = analyse([
      job([]), job([["shortlisted", 5]]), job([["applied", 3]], { applied_at: ago(3) }), job([["applied", 20], ["assessment", 12]]),
      job([["applied", 25], ["technical_interview", 9], ["offer_received", 1]]), job([["applied", 30], ["rejected", 20]], { role: "ai_engineer" }), job([["applied", 35]]), job([["shortlisted", 6], ["rejected", 5]]), job([["applied", 16], ["withdrawn", 2]]),
    ], NOW);
    expect(a.totals).toEqual({ found: 9, applied: 6, answers: 3, rejections: 1, interviews: 1, offers: 1, withdrawn: 1 });
    expect(a.funnel.map((f) => f.count)).toEqual([9, 8, 6, 2, 1, 1]);
    // The three day old application is left out of rates.
    expect([a.mature, a.rates.answered.hits, a.rates.answered.of, a.rates.positive.hits]).toEqual([5, 3, 5, 2]);
    expect(a.rejections).toMatchObject({ total: 1, before: 1, reply: 0, interview: 0, days: 10, silent: 1, enough: false });
    expect(a.roles.map((r) => [r.key, r.applied, r.rejected])).toEqual([["backend", 5, 0], ["ai_engineer", 1, 1]]);
    expect(a.trend.at(-1)).toEqual({ week: "2026-12-28", found: 0, applied: 0, answers: 0, interviews: 0 });
    expect(a.trend.map((w) => w.applied)).toEqual([0, 0, 1, 2, 1, 1, 1, 0]);
  });
});

describe("what it suggests", () => {
  const says = (jobs: HistoryJob[], w = {}) => analyse(jobs, NOW, { emails: 0, open: 0, strong: 0, ...w }).insights.map((i) => i.text).join("\n");
  it("warns that unanswered emails make the numbers too low", () => expect(says([], { emails: 2 })).toMatch(/2 emails about applications are waiting.*too low/));
  it("points at open jobs when little was sent", () => {
    expect(says([], { open: 12, strong: 3 })).toMatch(/applied to 0 jobs in the last 7 days\. 12 saved jobs are still open, 3 with/);
    expect(says(many(5, [["applied", 2]]), { open: 12 })).not.toMatch(/last 7 days/);
  });
  it("draws no conclusion from few cases", () => {
    const few = says(many(9, [["applied", 20]], { messaged: true }));
    expect(few).toBe("");
    expect(says(many(4, [["applied", 30], ["rejected", 20]]))).not.toMatch(/rejections/);
  });
  it("speaks up when there are enough", () => {
    expect(says(many(20, [["applied", 20]], { messaged: true }))).toMatch(/Only 0 of 20 applications/);
    expect(says(many(3, [["applied", 20]]))).toMatch(/3 applications got no answer in 14 days/);
    expect(says(many(6, [["applied", 30], ["rejected", 20]]))).toMatch(/6 of 6 rejections came before any conversation/);
    expect(says(many(6, [["applied", 30], ["hr_interview", 25], ["rejected", 20]]))).toMatch(/6 of 6 rejections came after an interview/);
    expect(says([...many(12, [["applied", 20], ["response_received", 15]], { messaged: true }), ...many(12, [["applied", 20]])])).toMatch(/“Applied and wrote to someone” got more positive replies \(12 of 12\)/);
    expect(says(many(3, [], { missing: ["Docker"] }))).toMatch(/Cloud and deployment is missing from your profile for 3 of 3 scored jobs/);
  });
});
