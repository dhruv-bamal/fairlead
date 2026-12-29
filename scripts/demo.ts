// Fills the LOCAL database with made-up people and companies, for tests and screenshots.
// It goes through the real worker, queue and database functions; only Claude and the network are replaced.
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dossierClaim, mailClaim, strategyClaim, type Mail } from "@fairlead/core";
import { signJob } from "@fairlead/core/signing";
import type { RunClaude } from "../apps/worker/src/claude.ts";
import { processOne } from "../apps/worker/src/main.ts";
import { fakeGmail } from "../tests/db/gmail.ts";
import { admin, clean, SIGNING_KEY, signIn } from "../tests/db/local.ts";

const PROFILE = {
  name: "Asha Example", headline: "Final-year CS student", email: "asha@example.test", phone: "+91 90000 00000", location: "Noida",
  skills: [{ group: "Languages", items: ["Python", "TypeScript", "SQL"] }, { group: "Backend", items: ["Node.js", "PostgreSQL", "REST APIs"] }],
  projects: [{ name: "Link shortener", stack: "TypeScript, PostgreSQL", bullets: ["Built an API with 8 endpoints and per-user access rules."] }],
  education: [{ school: "Example Institute", degree: "B.Tech Computer Science", period: "2023 to 2027" }],
  preferences: { roles: ["AI Engineer", "Backend Engineer"], locations: ["Noida", "Gurugram"], graduation_year: 2027, internship_min_inr_month: 25000, internship_max_inr_month: 75000 },
};
type Row = [company: string, title: string, family: string, place: string, mode: string, type: string, pay: [number, number, "month" | "year"] | null, ppo: boolean, points: number, skills: string[]];
const ROWS: Row[] = [
  ["Tarang AI", "Applied AI Intern", "applied_ai", "Gurugram", "hybrid", "internship", [50000, 60000, "month"], true, 9, ["Python", "LLM APIs", "PostgreSQL"]],
  ["Kiran Systems", "Backend Engineering Intern", "backend", "Noida", "onsite", "internship", [35000, 35000, "month"], true, 8.4, ["Node.js", "PostgreSQL", "Docker"]],
  ["Setu Robotics", "Forward Deployed Engineer, Graduate", "forward_deployed", "Bengaluru, India", "onsite", "full_time", [1200000, 1600000, "year"], false, 7.2, ["Python", "SQL", "Customer work"]],
  ["Megh Cloud", "AI Engineer Intern", "ai_engineer", "Remote - India", "remote", "internship", null, false, 6.6, ["Python", "RAG", "FastAPI"]],
  ["Nirmaan Labs", "Software Engineer I", "backend", "Delhi", "hybrid", "full_time", [900000, 1100000, "year"], false, 7.6, ["TypeScript", "Redis", "AWS"]],
  ["Chakra Data", "Machine Learning Intern", "ai_engineer", "Pune", "onsite", "internship", [25000, 30000, "month"], false, 5.1, ["PyTorch", "Python", "MLOps"]],
];
const slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, "-");
const link = ([c, t]: Row) => `https://${slug(c)}.example/jobs/${slug(t)}`;
const payText = (r: Row) => (r[6] ? `Pay: INR ${r[6][0]} to ${r[6][1]} per ${r[6][2]}` : "");
const usage = { model: "demo", turns: 1, input_tokens: 0, output_tokens: 0 };

/** Two of these lines say more than the profile does, to show what happens to them. */
const demoResume = {
  headline: "Final-year Computer Science student", summary: "Final-year student who builds backend services in Python and TypeScript.",
  skills: [{ id: "s0", items: ["Python", "TypeScript"] }], experience: [], achievements: [], certifications: [], wanted_terms: ["Python", "LLM APIs", "PostgreSQL"],
  projects: [{ id: "p0", bullets: [{ id: "p0.0", text: "Built a scalable API that serves 5,000 customers." }] }], notes: ["You lead with your API project, the closest proof of the backend work."],
};
const ABOUT = "https://tarang-ai.example/about";
const aboutPage = "Tarang AI builds phone agents for clinics. Priya Nair, founder. Write to priya@tarang-ai.example. We use Python and PostgreSQL. Our interviews have a small build task and one conversation.";
const review = { url: "https://reviews.example/tarang-ai", title: "Tarang AI reviews", text: "Good mentors, but releases can mean late evenings." };
const demoResearch = {
  facts: [
    { topic: "business", text: "Tarang AI makes phone agents that book clinic visits.", quote: "Tarang AI builds phone agents for clinics", source_url: ABOUT },
    { topic: "technology", text: "The team works in Python and PostgreSQL.", quote: "We use Python and PostgreSQL", source_url: ABOUT },
    { topic: "hiring", text: "Interviews are a small build task and one conversation.", quote: "Our interviews have a small build task", source_url: ABOUT },
    { topic: "reviews", text: "One reviewer says the mentors are good but releases can run late.", quote: "releases can mean late evenings", source_url: review.url },
    { topic: "red_flags", text: "This made-up claim is not in its source, so only the link is kept.", quote: "a claim that is not on any page", source_url: ABOUT },
  ],
  people: [{ name: "Priya Nair", title: "Founder", kind: "founder", profile_url: null, email: "priya@tarang-ai.example", source_url: ABOUT }],
  not_found: ["Team size"],
};
const demoPlan = (contact: string | null) => ({
  routes: [{ route: "founder_outreach", why: "The team is small and the founder's work address is public." }, { route: "direct_application", why: "The form is open, so apply on the same day." }],
  summary: "Write to the founder with one clear project, then apply through the form. Your API work fits, and the gap is a project that uses a language model.",
  risks: ["The posting asks for LLM APIs, which your profile does not show."],
  steps: [
    { text: "Send Priya Nair the approved email", kind: "message", in_days: 0 }, { text: "Apply on the company site with the tailored resume", kind: "apply", in_days: 1 },
    { text: "Practise explaining the access rules in your link shortener", kind: "prepare", in_days: 3 },
  ],
  messages: [
    { purpose: "cold_email", contact_id: contact, subject: "Applied AI Intern: a question from a 2027 graduate", body: "I am writing about the Applied AI Intern role. I am a final-year Computer Science student and graduate in 2027.\n\nI built a link shortener API with 8 endpoints and per-user access rules in TypeScript and PostgreSQL. I have not built with LLM APIs yet, and I would like to learn that on your clinic phone agents.\n\nWould you consider a student who is strong on backend work?", follow_up: "I wanted to check whether the internship is still open. I can share the code for the link shortener if that helps.", follow_up_in_days: 5 },
    { purpose: "linkedin_note", contact_id: contact, subject: "", body: "I built an API used by 5,000 people and would like to ask about your AI internship.", follow_up: "Is the internship still open?", follow_up_in_days: 6 },
  ],
});
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const spoken = (n: number) => new Date(`${day(n)}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const email = (n: number, from_name: string, from_email: string, subject: string, text: string): Mail =>
  ({ id: `18c0000${n}`, thread: `18c0000${n}`, from_name, from_email, subject, text, snippet: text.slice(0, 120), received_at: new Date(Date.now() - (10 - n) * 3_600_000).toISOString(), sender_ok: true, bulk: false });
const TEST_BY = `by ${spoken(2)}`, CALL_ON = `on ${spoken(3)} at 3 pm`;
const inbox = [
  email(1, "Setu Robotics Hiring", "no-reply@ashbyhq.com", "Your online test for Setu Robotics", `Thank you for your interest in the Forward Deployed Engineer, Graduate role. Please complete the online test ${TEST_BY}.`),
  email(2, "Rohit Bansal", "rohit@kiran-systems.example", "Backend Engineering Intern: a short call", `Hi Asha, we liked your application. Can we have a 30 minute technical call ${CALL_ON}?`),
  email(3, "Careers", "careers@vayu-energy.example", "Your application to Vayu Energy", "Thank you for applying to Vayu Energy. We will write to you within two weeks."),
  email(4, "Riya, HR Team", "noreply@hiring.talent-hub.example", "Schedule your interview now", "You have been shortlisted for an opportunity at Globex. Pay the refundable registration fee of ₹499 to book your interview."),
];
const demoEmails = (prompt: string) => {
  const id = (company: string) => prompt.match(new RegExp(`"id": "([0-9a-f-]{36})",\\s+"company": "${company}"`))?.[1] ?? null;
  return { emails: [
    { n: 1, kind: "assessment", application_id: id("Setu Robotics"), summary: "Setu Robotics asks you to finish an online test.", quote: `Please complete the online test ${TEST_BY}.`, clear: true, event: { date: day(2), words: TEST_BY } },
    { n: 2, kind: "interview", application_id: id("Kiran Systems"), summary: "Rohit Bansal proposes a 30 minute technical call.", quote: `Can we have a 30 minute technical call ${CALL_ON}?`, clear: true, round: "technical", event: { date: day(3), words: CALL_ON } },
    { n: 3, kind: "confirmation", application_id: null, summary: "Vayu Energy received your application.", quote: "Thank you for applying to Vayu Energy.", clear: true },
    { n: 4, kind: "interview", application_id: null, summary: "An interview for Globex that asks for a fee.", quote: "You have been shortlisted for an opportunity at Globex.", clear: true, company: "Globex" },
  ] };
};
const runClaude: RunClaude = async (o) => {
  if (o.schema === mailClaim) return { usage, output: demoEmails(o.prompt) };
  if (o.schema === dossierClaim) { o.onHits?.([review]); return { usage, output: demoResearch }; }
  if (o.schema === strategyClaim) return { usage, output: demoPlan(o.prompt.match(/"id": "([0-9a-f-]{36})"/)?.[1] ?? null) };
  if (o.schema && o.prompt.includes("a program marked lines")) return { usage, output: { messages: [] } };
  if (o.prompt.includes("Refer to parts by id")) return { usage, output: demoResume };
  if (o.schema) {
    const ids = [...o.prompt.matchAll(/"id": "([0-9a-f-]{36})",\s+"title": "([^"]+)"/g)];
    return { usage, output: { matches: ids.map(([, id, title]) => {
      const row = ROWS.find((r) => r[1] === title)!;
      const p = (n: number, why: string) => ({ points: Math.max(0, Math.min(10, n)), why });
      const have = row[9].filter((s) => JSON.stringify(PROFILE.skills).includes(s));
      return {
        opportunity_id: id, eligible: row[5] === "internship" ? "yes" : "likely", eligibility_note: "Open to students graduating in 2027.",
        criteria: { skills: p(row[8], `${have.length} of ${row[9].length} listed skills are in the profile`), role_fit: p(row[8] + 1, "Close to a target role"), eligibility: p(row[8] + 0.5, "Graduation year fits"), evidence: p(row[8] - 3, "One relevant project"), preferences: p(row[3].match(/Noida|Gurugram|Delhi/) ? 10 : 5, row[3]) },
        matched_skills: have, missing_skills: row[9].filter((s) => !have.includes(s)), strengths: ["The link shortener shows working API and database skills."], weaknesses: ["No deployed project that uses a language model."],
        outlook: row[8] > 8 ? "strong" : row[8] > 6 ? "reasonable" : "long_shot", outlook_reason: "Based on skill overlap and project depth.", preparation: ["Deploy a small project that uses one of the missing skills."], best_first_move: row[8] > 8 ? "founder_outreach" : "direct_application",
      };
    }) } };
  }
  for (const r of ROWS) {
    o.onActivity?.("search", `${r[1]} ${r[3]} 2027`);
    o.onActivity?.("fetch", new URL(link(r)).hostname, link(r));
    await o.onRecord!({
      company: r[0], title: r[1], role_family: r[2], location: r[3], work_mode: r[4], employment_type: r[5], apply_url: link(r), source_url: link(r), skills: r[9],
      description: `Work with a small team on ${r[2].replace("_", " ")} features that customers use every day.`, company_summary: "A made-up company for demonstration.", company_stage: "Seed",
      comp_min: r[6]?.[0], comp_max: r[6]?.[1], comp_period: r[6]?.[2], comp_currency: r[6] ? "INR" : undefined, ppo: r[7] ? "yes" : "unknown",
      eligibility: "Students graduating in 2027", quotes: { ...(r[6] && { compensation: payText(r) }), ...(r[7] && { ppo: "a pre-placement offer for strong interns" }) },
    });
  }
  return { usage, output: null };
};

const password = randomBytes(18).toString("base64url");
const [owner, worker] = [await signIn("owner", "owner"), await signIn("worker", "worker")];
const id = (await owner.auth.getUser()).data.user!.id;
await admin.auth.admin.updateUserById(id, { password });
writeFileSync(".env.e2e.local", `E2E_EMAIL=owner@fairlead.test\nE2E_PASSWORD=${password}\n`, { mode: 0o600 });
await clean();
await admin.from("profile").upsert({ id: true, data: PROFILE });
await admin.from("company_boards").update({ active: false }).neq("slug", "");
await owner.from("agent_jobs").insert(signJob({ kind: "discover", params: { target: 10 } }, SIGNING_KEY));
await processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "demo" }, {
  runClaude, getJson: async () => ({ status: 404, body: null }),
  getPageText: async (url) => { const r = ROWS.find((x) => link(x) === url)!; return { status: 200, text: `${r[1]}. ${payText(r)}. ${r[7] ? "We make a pre-placement offer for strong interns." : ""} Apply now.` }; },
});
const { data: first } = await owner.from("opportunities").select("id, title").eq("title", "Applied AI Intern").single();
await owner.from("agent_jobs").insert(signJob({ kind: "resume", params: { opportunity_id: first!.id } }, SIGNING_KEY));
await processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "demo" }, { runClaude, getJson: async () => ({ status: 404, body: null }), getPageText: async () => ({ status: 200, text: "Applied AI Intern. Python, LLM APIs, PostgreSQL." }) });
await worker.rpc("worker_heartbeat", { p_version: "demo", p_ready: true, p_detail: null, p_quota: { utilization: 0.42, rateLimitType: "seven_day", at: new Date().toISOString() } });
const { data: apps } = await owner.from("applications").select("id, opportunities(title)");
const of = (title: string) => apps!.find((a) => (a.opportunities as unknown as { title: string }).title === title)!.id;
await owner.from("applications").update({ stage: "shortlisted" }).eq("id", of("Applied AI Intern"));
await owner.from("applications").update({ stage: "applied" }).eq("id", of("Backend Engineering Intern"));
await owner.from("applications").update({ stage: "outreach", next_action: "Send the follow-up to the founder", next_action_due: day(-1) }).eq("id", of("Software Engineer I"));
await owner.from("agent_jobs").insert(signJob({ kind: "strategy", params: { opportunity_id: first!.id } }, SIGNING_KEY));
await processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "demo" }, { runClaude, getJson: async () => ({ status: 404, body: null }), getPageText: async (url) => (url === ABOUT ? { status: 200, text: aboutPage, links: ["mailto:priya@tarang-ai.example"] } : { status: 200, text: "Applied AI Intern. Python, LLM APIs, PostgreSQL." }) });
await owner.from("agent_jobs").insert(signJob({ kind: "mail", params: {} }, SIGNING_KEY));
await processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "demo" }, { runClaude, gmail: () => fakeGmail({ inbox, address: "asha@example.test" }).gmail });
console.log("Demo data is ready. Local sign-in details are in .env.e2e.local");
process.exit(0);
