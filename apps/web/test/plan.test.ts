import { describe, expect, it } from "vitest";
import type { Job, Message, OutreachRow, Step } from "../src/lib/data";
import { dailyPlan, progress, threadState } from "../src/lib/plan";

const now = "2026-12-25";
const job = (id: string, stage = "shortlisted") => ({ id, title: "Intern", company: { name: "Acme" }, vacancy: "open", deadline_on: null, match: null, application: { id: `app-${id}`, stage, next_action: null, next_action_due: null, applied_at: null } }) as unknown as Job;
const message = (over: Partial<Message> = {}, id = "j1") => ({ id: "m1", parent_id: null, status: "draft", due_on: null, sent_at: null, contact: { name: "Ravi Kumar" }, job: { id, title: "Intern", company: "Acme" }, ...over }) as OutreachRow;
const step = (text: string, due_on: string, application_id = "app-j1") => ({ id: text, application_id, text, due_on }) as Step;
const titles = (jobs: Job[], extra: Parameters<typeof dailyPlan>[2]) => Object.fromEntries(dailyPlan(jobs, now, extra).map((g) => [g.title, g.tasks.map((t) => (t.late ? `late: ${t.label}` : t.label))]));

describe("the daily plan", () => {
  it("lists due steps, and leaves out later ones and finished jobs", () => {
    const steps = [step("Apply", "2026-12-24"), step("Ask", now), step("Later", "2026-12-26"), step("Old", now, "app-j2")];
    expect(titles([job("j1"), job("j2", "rejected")], { steps })["Due now"]).toEqual(["late: Apply", "Ask"]);
  });
  it("shows rounds for three days ahead, asks for a missing date, and asks how past ones went", () => {
    const round = (id: string, on_date: string | null, over: object = {}) => ({ id, application_id: "app-j1", kind: "technical" as const, name: "", on_date, at_time: "15:30:00", status: "planned" as const, preparation: null, ...over });
    const rounds = [round("a", "2026-12-26"), round("b", now, { kind: "assessment", preparation: {} as never }), round("c", null, { at_time: null }), round("d", "2026-12-24"), round("e", "2026-12-29"), round("f", now, { status: "done" }), round("g", now, { application_id: "app-gone" })];
    const plan = titles([job("j1", "applied")], { rounds });
    expect(plan["Interviews and assessments"]).toEqual(["Assessment, by 3:30 pm", "Tomorrow: Technical interview at 3:30 pm. Not prepared", "Technical interview, no date yet. Not prepared"]);
    expect(plan["Due now"]).toEqual(["Write down how it went: Technical interview"]);
  });
  it("puts approved messages before drafts, and follow-ups only when their day comes", () => {
    const plan = titles([job("j1")], { messages: [
      message({ id: "a" }), message({ id: "b", status: "approved" }), message({ id: "c", parent_id: "x", due_on: now }), message({ id: "d", parent_id: "a", due_on: null }), message({ id: "e", parent_id: "y", due_on: "2026-12-27" }), message({ id: "f", contact: null }), message({}, "gone"),
    ] });
    expect(plan.Messages).toEqual(["Send to Ravi Kumar", "Review the draft to Ravi Kumar", "Review the draft to someone at Acme"]);
    expect(plan["Follow up"]).toEqual(["Follow up with Ravi Kumar"]);
  });
  it("counts sent messages and applications by Indian date", () => {
    expect(progress(["2026-12-24T19:00:00Z"], [], ["2026-12-25T05:00:00Z", "2026-12-24T10:00:00Z"], now)).toEqual({ applications: 1, outreach: 1, streak: 2 });
    // An old application added today is not today's work.
    expect(progress(["2026-12-07T10:00:00Z"], [{ to_stage: "applied", created_at: "2026-12-25T05:00:00Z" }], [], now)).toEqual({ applications: 0, outreach: 0, streak: 0 });
    expect(progress([], [], [], now)).toEqual({ applications: 0, outreach: 0, streak: 0 });
  });
});

it("sorts a conversation by what it needs next", () => {
  const next = (over: Partial<Message>) => message({ id: "n", parent_id: "m1", ...over });
  const state = (...m: Message[]) => threadState(m, now);
  expect(state(message(), next({}))).toBe("review");
  expect(state(message({ status: "approved" }))).toBe("ready");
  expect(state(message({ status: "sent" }), next({ due_on: "2026-12-30" }))).toBe("waiting");
  expect(state(message({ status: "no_reply" }), next({ due_on: now }))).toBe("follow_up");
  expect(state(message({ status: "no_reply" }))).toBe("done");
  expect(state(message({ status: "sent" }), next({ status: "replied" }))).toBe("done");
});
