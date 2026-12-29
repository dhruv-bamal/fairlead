import { expect, test, type Page } from "@playwright/test";
import { dossierClaim, prepareClaim, reportsClaim, strategyClaim, type Mail } from "@fairlead/core";
import type { RunClaude } from "../../apps/worker/src/claude.ts";
import { processOne } from "../../apps/worker/src/main.ts";
import { fakeGmail } from "../db/gmail.ts";
import { SIGNING_KEY, signIn } from "../db/local.ts";

// Run `npx tsx scripts/demo.ts` first. Uses made-up data in the local database only.
const signInOnPage = async (page: Page) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL!);
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("region", { name: "Job search" })).toBeVisible();
};

test("signed-out visitors reach nothing", async ({ page, request }) => {
  for (const path of ["/", "/jobs", "/board", "/inbox", "/outreach", "/interviews", "/analytics", "/resumes", "/profile", "/settings"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
  const res = await request.get("/api/export?format=json", { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(await res.text()).not.toContain("Asha");
  for (const kind of ["resumes", "documents"]) expect((await request.get(`/api/${kind}/${crypto.randomUUID()}`, { maxRedirects: 0 })).status()).toBe(307);
  const headers = (await request.get("/login")).headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
});

test("a wrong password gets a plain message", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(process.env.E2E_EMAIL!);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("That email and password do not match.")).toBeVisible();
});

test.describe("signed in", () => {
  const problems: string[] = [];
  test.beforeEach(async ({ page }) => {
    problems.length = 0;
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    await signInOnPage(page);
  });
  test.afterEach(() => expect(problems).toEqual([]));

  test("today shows goals and overdue work first", async ({ page }) => {
    await expect(page.getByRole("heading", { level: 2 })).toHaveText([/^Interviews and assessments/, /^Due now/, /.*/, /.*/, /.*/].slice(0, await page.getByRole("heading", { level: 2 }).count()));
    await expect(page.getByRole("link", { name: /Setu Robotics .*Assessment\. Not prepared/ })).toBeVisible();
    await expect(page.getByText("Overdue: Send the follow-up to the founder")).toBeVisible();
    await expect(page.getByRole("meter", { name: "Applications today" })).toHaveAttribute("aria-valuenow", "1");
    await page.screenshot({ path: "test-results/today.png" });
  });

  test("filters jobs and opens details", async ({ page }) => {
    await page.getByRole("link", { name: "Jobs" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Found" })).toHaveCount(6);
    await page.screenshot({ path: "test-results/jobs.png" });
    await page.getByLabel("PPO").selectOption("yes");
    await expect(page.getByRole("listitem").filter({ hasText: "Found" })).toHaveCount(2);
    await page.getByRole("button", { name: /Applied AI Intern/ }).click();
    const panel = page.getByRole("dialog", { name: "Applied AI Intern" });
    await expect(panel.getByText("Verified").first()).toBeVisible();
    await expect(panel.getByRole("link", { name: "Open application" })).toHaveAttribute("href", /^https:\/\/tarang-ai\.example/);
    await page.screenshot({ path: "test-results/panel.png" });
    await panel.getByLabel("Notes").fill("Ask about the team size");
    await panel.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Notes")).toHaveValue("Ask about the team size");
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/jobs$/);
  });

  test("every page fits a phone", async ({ browser, page }) => {
    const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, userAgent: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36" });
    const small = await phone.newPage();
    for (const path of ["/", "/jobs", "/board", "/inbox", "/outreach", "/interviews", "/analytics", "/resumes", "/profile", "/settings"]) {
      await small.goto(path);
      await expect(small.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
      const wide = await small.evaluate<number>("Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll('header *')].map((e) => e.getBoundingClientRect().right)) - innerWidth");
      expect(wide, path).toBeLessThanOrEqual(1);
    }
    await phone.close();
  });

  test("another run does not hide the search button", async ({ page }) => {
    await page.goto("/inbox");
    await page.getByRole("button", { name: "Sync emails" }).click();
    await expect(page.getByRole("button", { name: "Reading email…" })).toBeVisible();
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Search jobs" })).toBeEnabled();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  });

  test("dragging a card moves it and records history", async ({ page }) => {
    await page.goto("/board");
    const card = page.getByRole("button", { name: /AI Engineer Intern, Megh Cloud/ });
    const target = page.getByRole("region", { name: "Preparing" });
    const [from, to] = [(await card.boundingBox())!, (await target.boundingBox())!];
    await page.mouse.move(from.x + 40, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(to.x + 100, to.y + 120, { steps: 12 });
    await page.mouse.up();
    await expect(target.getByRole("button", { name: /AI Engineer Intern/ })).toBeVisible();
    await page.screenshot({ path: "test-results/board.png" });
    await page.reload();
    await target.getByRole("button", { name: /AI Engineer Intern/ }).click();
    await expect(page.getByText("Discovered → Preparing").first()).toBeVisible();
  });

  test("a search reaches the worker and its real steps stream back", async ({ page }) => {
    const worker = await signIn("worker", "worker");
    await page.getByRole("button", { name: "Search jobs" }).click();
    await expect(page.getByText("Waiting for your Mac")).toBeVisible();
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const runClaude: RunClaude = async (o) => {
      if (o.web) {
        o.onActivity!("search", "forward deployed intern gurugram");
        await gate;
        await o.onRecord!({ company: "Live Test Co", title: "Forward Deployed Intern", role_family: "forward_deployed", apply_url: "https://live.example/1", source_url: "https://live.example/1", description: "Made up." });
      }
      return { usage: { model: "fake", turns: 1, input_tokens: 0, output_tokens: 0 }, output: { matches: [] } };
    };
    const run = processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "fake" }, { runClaude, getJson: async () => ({ status: 404, body: null }), getPageText: async () => ({ status: 200, text: "Forward Deployed Intern" }) });
    // Appears while the run is still going, without a reload.
    await expect(page.getByText("Searching: forward deployed intern gurugram")).toBeVisible();
    await page.screenshot({ path: "test-results/live.png" });
    release();
    await run;
    await expect(page.getByText("Found 1 new job")).toBeVisible();
    await expect(page.getByRole("link", { name: /Forward Deployed Intern Live Test Co/ })).toBeVisible();
  });

  test("copies the profile to a resume, edits it as a new version and downloads both formats", async ({ page }) => {
    await page.goto("/resumes");
    await page.getByRole("button", { name: "From profile" }).click();
    const item = page.getByRole("listitem").filter({ hasText: "Full profile" }).first();
    await expect(item).toBeVisible();
    const href = (await item.getByRole("link", { name: "PDF" }).first().getAttribute("href"))!;
    const pdf = await page.request.get(href);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.headers()["content-disposition"]).toBe('attachment; filename="Asha_Example_Resume.pdf"');
    const word = await page.request.get(href.replace("pdf", "docx"));
    expect((await word.body()).subarray(0, 2).toString()).toBe("PK");

    await item.getByRole("button", { name: /Full profile/ }).first().click();
    const panel = page.getByRole("dialog", { name: "Full profile" });
    await panel.getByRole("button", { name: "Edit" }).click();
    await panel.getByLabel("Headline").fill("Backend student");
    await panel.getByLabel("Link shortener, line 1", { exact: true }).fill("Built an API with 8 endpoints.");
    await page.screenshot({ path: "test-results/resume-edit.png" });
    await panel.getByRole("button", { name: "Save new version" }).click();
    await expect(panel.getByText("Your profile says: Built an API with 8 endpoints and per-user access rules.")).toBeVisible();
    await expect(panel.getByText("Backend student")).toBeVisible();
    await panel.getByRole("button", { name: "Close" }).click();
    await expect(item.getByText(/Edited by you/)).toBeVisible();
    await expect(item.getByText(/older version/)).toBeVisible();
  });

  test("tailors a resume from a job, and shows what was refused", async ({ page }) => {
    const worker = await signIn("worker", "worker");
    await page.goto("/jobs");
    await page.getByRole("button", { name: /Backend Engineering Intern/ }).click();
    const panel = page.getByRole("dialog", { name: "Backend Engineering Intern" });
    await panel.getByRole("button", { name: "Tailor for this job" }).click();
    await expect(panel.getByRole("button", { name: "Tailoring on your Mac…" })).toBeDisabled();
    const output = { headline: "", summary: "", skills: [], experience: [], achievements: [], certifications: [], wanted_terms: ["Docker", "Node.js"], notes: ["You lead with your API project."],
      projects: [{ id: "p0", bullets: [{ id: "p0.0", text: "Built a scalable Docker platform for customers." }] }] };
    await processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "fake" }, { runClaude: async () => ({ usage: { model: "fake", turns: 1, input_tokens: 0, output_tokens: 0 }, output }), getJson: async () => ({ status: 404, body: null }), getPageText: async () => ({ status: 200, text: "Backend Engineering Intern" }) });
    // Arrives without a reload.
    await expect(panel.getByText("Recommended: made for this job")).toBeVisible();
    await panel.getByLabel("I applied with this version").check();
    await expect(panel.getByText(/Resume used: Kiran Systems, Backend Engineering Intern, version 1/)).toBeVisible();
    await panel.getByRole("heading", { name: "Resume" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/job-resume.png" });
    await panel.getByRole("link", { name: "Kiran Systems, Backend Engineering Intern" }).click();
    const resume = page.getByRole("dialog", { name: "Kiran Systems, Backend Engineering Intern" });
    await expect(resume.getByText("“Docker” is not in your profile here.")).toBeVisible();
    await expect(resume.getByRole("listitem").filter({ hasText: "Built an API with 8 endpoints and per-user access rules." })).toBeVisible();
    await page.screenshot({ path: "test-results/resume.png" });
  });

  test("a message needs approval, and sending it dates the follow-up", async ({ page }) => {
    await page.goto("/outreach");
    await expect(page.getByRole("heading", { name: /Drafts to review 2/ })).toBeVisible();
    await page.screenshot({ path: "test-results/outreach.png", fullPage: true });
    // A line that code could not support must be confirmed by hand first.
    const note = page.getByRole("article", { name: "LinkedIn invitation note to Priya Nair" });
    await expect(note.getByText("“I built an API used by 5,000 people and would like to ask about your AI internship.”")).toBeVisible();
    await expect(note.getByRole("button", { name: "Approve" })).toBeDisabled();
    await note.getByRole("button", { name: "Edit" }).click();
    await note.getByLabel("Message").fill("Hi Priya, I built a link shortener API and would like to ask about your AI internship.");
    await note.getByRole("button", { name: "Save" }).click();
    await expect(note.getByRole("button", { name: "Approve" })).toBeEnabled();

    const email = page.getByRole("article", { name: "Email to Priya Nair" });
    await expect(email.getByRole("button", { name: "I sent it" })).toHaveCount(0);
    await email.getByRole("button", { name: "Approve" }).click();
    const href = (await email.getByRole("link", { name: "Open in email" }).getAttribute("href"))!;
    expect(href).toMatch(/^mailto:priya@tarang-ai\.example\?subject=Applied%20AI%20Intern/);
    expect(decodeURIComponent(href)).toContain("Best regards,\r\nAsha Example");
    await email.getByRole("button", { name: "I sent it" }).click();
    await expect(page.getByRole("heading", { name: /Waiting for a reply 1/ })).toBeVisible();
    await expect(page.getByRole("article", { name: "Follow-up to Priya Nair" }).getByText(/^Send on \d+ \w+ if there is no reply\.$/)).toBeVisible();
    await page.goto("/");
    await expect(page.getByRole("meter", { name: "Outreach today" })).toHaveAttribute("aria-valuenow", "1");

    await page.goto("/jobs");
    await page.getByRole("button", { name: /Applied AI Intern/ }).click();
    const panel = page.getByRole("dialog", { name: "Applied AI Intern" });
    await expect(panel.getByText("Personal opinions, not facts.")).toBeVisible();
    await expect(panel.getByText("This made-up claim")).toHaveCount(0);
    await expect(panel.getByText(/^A possible warning on tarang-ai\.example could not be confirmed/)).toBeVisible();
    const step = panel.getByRole("checkbox", { name: "Send Priya Nair the approved email" });
    await step.check();
    await expect(panel.getByText("Done: Send Priya Nair the approved email")).toBeVisible();
    await expect(step).toBeChecked();
    await panel.getByRole("heading", { name: "Application plan" }).evaluate((e) => e.scrollIntoView());
    await page.screenshot({ path: "test-results/plan.png" });
    await panel.getByRole("heading", { name: "Company research" }).evaluate((e) => e.scrollIntoView());
    await page.screenshot({ path: "test-results/research.png" });
    await panel.getByRole("button", { name: "They replied" }).click();
    await expect(panel.getByText("Shortlisted → Response received")).toBeVisible();
  });

  test("prepares an application from the panel, with your own person and message", async ({ page }) => {
    const worker = await signIn("worker", "worker");
    await page.goto("/jobs");
    await page.getByRole("button", { name: /Machine Learning Intern/ }).click();
    const panel = page.getByRole("dialog", { name: "Machine Learning Intern" });
    await panel.getByRole("button", { name: "Shortlist and prepare" }).click();
    await expect(panel.getByRole("button", { name: "Working on your Mac…" })).toBeDisabled();
    await expect(panel.getByText("Discovered → Shortlisted")).toBeVisible();
    const usage = { model: "fake", turns: 1, input_tokens: 0, output_tokens: 0 };
    const runClaude: RunClaude = async (o) => ({ usage, output: o.schema === dossierClaim ? { facts: [], people: [], not_found: ["Everything"] } : o.schema === strategyClaim ? {
      routes: [{ route: "direct_application", why: "Nobody was found to write to." }], summary: "Apply through the form.", risks: [], steps: [{ text: "Apply on the site", kind: "apply", in_days: 1 }, { text: "Look for alumni there", kind: "check", in_days: 2 }],
      messages: [{ purpose: "cold_email", contact_id: null, subject: "Machine Learning Intern", body: "Is the internship open to 2027 graduates?", follow_up: "", follow_up_in_days: 5 }],
    } : null });
    await processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "fake" }, { runClaude, getJson: async () => ({ status: 404, body: null }), getPageText: async () => ({ status: 200, text: "Machine Learning Intern" }) });
    // Arrives without a reload.
    await expect(panel.getByText("Apply through the form.")).toBeVisible();
    await expect(panel.getByText("Nobody was found on public pages.")).toBeVisible();
    const email = panel.getByRole("article", { name: "Email" });
    await expect(email.getByRole("button", { name: "Approve" })).toBeDisabled();
    await panel.getByRole("button", { name: "Add a person" }).click();
    await panel.getByLabel("Name", { exact: true }).fill("Dev Mehta");
    await panel.getByLabel("Work email").fill("dev@chakra.example");
    await panel.getByRole("button", { name: "Save", exact: true }).first().click();
    await expect(panel.getByText("Added by you")).toBeVisible();
    await email.getByRole("button", { name: "Edit" }).click();
    await email.getByRole("combobox").selectOption({ label: "Dev Mehta, Recruiter" });
    await email.getByRole("button", { name: "Save" }).click();
    // Choosing a person fills in the greeting.
    await expect(panel.getByRole("article", { name: "Email to Dev Mehta" }).getByText("Hi Dev,")).toBeVisible();
    await panel.getByRole("article", { name: "Email to Dev Mehta" }).getByRole("button", { name: "Approve" }).click();
    await expect(panel.getByText("Message to Dev Mehta approved")).toBeVisible();
  });

  test("keeps a fake invitation apart from real ones, until you say otherwise", async ({ page }) => {
    await page.goto("/inbox");
    const fake = page.getByRole("article", { name: "Likely spam from Riya, HR Team" });
    await expect(fake).toContainText("It asks you to pay");
    await expect(page.getByRole("heading", { name: "Needs your review 2" })).toBeVisible();
    await fake.getByRole("button", { name: "Not spam" }).click();
    await expect(page.getByRole("heading", { name: "Needs your review 3" })).toBeVisible();
    await page.getByRole("article", { name: "Interview invitation from Riya, HR Team" }).getByRole("button", { name: "Spam", exact: true }).click();
    await expect(fake).toBeVisible();
    await expect(page.getByRole("heading", { name: "Needs your review 2" })).toBeVisible();
  });

  test("counts from saved history, and draws no conclusion from a few cases", async ({ page }) => {
    await page.getByRole("link", { name: "See analytics" }).click();
    await expect(page).toHaveURL(/\/analytics$/);
    const totals = page.getByRole("region", { name: "Totals" });
    await expect(totals).toContainText(/Found\d+/);
    await expect(page.getByText("too few for a percentage").first()).toBeVisible();
    await expect(page.getByText(/Too early to compare/).first()).toBeVisible();
    await expect(page.locator("main, body").first()).not.toContainText(/NaN|Infinity|undefined/);
    await page.getByText("Show as a table").click();
    await expect(page.getByRole("columnheader", { name: "Week of" })).toBeVisible();
    const bar = page.getByRole("figure", { name: "Found each week" }).locator(".group").last();
    await bar.hover();
    await expect(bar.getByRole("tooltip")).toBeVisible();
    await page.screenshot({ path: "test-results/analytics.png", fullPage: true });
  });

  test("reviews an email, undoes an automatic change and drafts a reply", async ({ page }) => {
    await expect(page.getByText("2 emails need your review.")).toBeVisible();
    await page.getByRole("link", { name: "Open inbox" }).click();
    const call = page.getByRole("article", { name: "Interview invitation from Rohit Bansal" });
    await expect(call.getByText("Confirm the round and the date")).toBeVisible();
    await expect(call.getByText(/^Confirming adds it to Interviews for \d+ \w+, 3 pm\. The email says “on /)).toBeVisible();
    await expect(call.getByLabel("Move it to")).toHaveValue("technical_interview");
    await page.screenshot({ path: "test-results/inbox.png" });

    // A clear email moved this job by itself. Undo puts it back and asks you.
    const auto = page.getByRole("article", { name: "Assessment from Setu Robotics Hiring" });
    await expect(auto.getByText("Recorded automatically")).toBeVisible();
    await expect(auto.getByText("Discovered → Assessment")).toBeVisible();
    await auto.getByRole("button", { name: "Undo" }).click();
    await expect(auto.getByRole("button", { name: "Confirm" })).toBeVisible();
    await auto.getByRole("button", { name: "Confirm" }).click();
    await expect(auto.getByText("Confirmed by you")).toBeVisible();

    // No saved job matches this one, so it cannot be confirmed without a choice.
    const unknown = page.getByRole("article", { name: "Application received from Careers" });
    await expect(unknown.getByText("No saved job matches this email")).toBeVisible();
    await expect(unknown.getByRole("combobox").first()).toHaveValue("");
    await unknown.getByRole("button", { name: "Dismiss" }).click();
    await expect(unknown.getByText("Dismissed")).toBeVisible();
    await unknown.getByRole("button", { name: "Review again" }).click();
    await unknown.getByRole("button", { name: "Add as a new job" }).click();
    await expect(unknown.getByLabel("Company")).toHaveValue("Vayu Energy");
    await expect(unknown.getByLabel("Stage")).toHaveValue("applied");
    await unknown.getByLabel("Role").fill("Backend Intern");
    await page.screenshot({ path: "test-results/add-job.png" });
    await unknown.getByRole("button", { name: "Add job" }).click();
    await expect(unknown.getByText("Added as a new job by you")).toBeVisible();
    await expect(unknown.getByText("Discovered → Applied")).toBeVisible();

    await call.getByRole("button", { name: "Confirm" }).click();
    await expect(call.getByText("Applied → Technical interview")).toBeVisible();
    await call.getByRole("button", { name: "Draft a reply" }).click();
    await expect(call.getByRole("button", { name: "Drafting on your Mac…" })).toBeDisabled();
    const worker = await signIn("worker", "worker");
    const stored: Mail = { id: "18c00002", thread: "18c00002", from_name: "Rohit Bansal", from_email: "rohit@kiran-systems.example", subject: "Backend Engineering Intern: a short call", snippet: "", received_at: new Date().toISOString(), sender_ok: true, bulk: false, text: "Can we have a call?" };
    const box = fakeGmail({ inbox: [stored], address: "asha@example.test" });
    const usage = { model: "fake", turns: 1, input_tokens: 0, output_tokens: 0 };
    const work = () => processOne(worker, { signingKey: SIGNING_KEY, claudeToken: "fake" }, { gmail: () => box.gmail, runClaude: async () => ({ usage, output: { body: "Thank you for the invitation. The time works for me." } }) });
    await work();
    // Arrives without a reload.
    await call.getByRole("link", { name: "See the reply draft" }).click();
    const draft = page.getByRole("article", { name: "Reply to Rohit Bansal" });
    await expect(draft.getByText("Hi Rohit,")).toBeVisible();
    await draft.getByRole("button", { name: "Approve" }).click();
    await draft.getByRole("button", { name: "Save to Gmail drafts" }).click();
    await expect(draft.getByRole("button", { name: "Saving on your Mac…" })).toBeDisabled();
    await work();
    await expect(draft.getByRole("button", { name: "In your Gmail drafts" })).toBeDisabled();
    expect(box.drafts).toMatchObject([{ to: "rohit@kiran-systems.example", answers: { thread: "18c00002" } }]);
    await page.screenshot({ path: "test-results/reply.png" });

    await page.goto("/settings");
    await expect(page.getByText("Connected to asha@example.test")).toBeVisible();
    await page.getByLabel(/^Check once a day/).uncheck();
    await expect(page.getByLabel(/^Put a reminder in my inbox/)).toBeDisabled();
    await page.getByLabel(/^Check once a day/).check();
    await expect(page.getByLabel(/^Put a reminder in my inbox/)).toBeEnabled();
    await page.screenshot({ path: "test-results/settings.png" });
  });

  test("prepares a round, keeps reports apart from practice, and records how it went", async ({ page }) => {
    await page.getByRole("link", { name: "Interviews" }).click();
    await expect(page.getByRole("heading", { name: "Upcoming 2" })).toBeVisible();
    await expect(page.getByText("0 of 3 finished rounds.")).toBeVisible();
    await page.getByRole("button", { name: /Technical interview\s*Kiran Systems/ }).click();
    const panel = page.getByRole("dialog", { name: "Technical interview" });
    await panel.getByRole("button", { name: "Prepare me" }).click();
    await expect(panel.getByRole("button", { name: "Working on your Mac…" })).toBeDisabled();
    const story = "https://stories.example/kiran-systems";
    const usage = { model: "fake", turns: 1, input_tokens: 0, output_tokens: 0 };
    const runClaude: RunClaude = async (o) => ({ usage, output: o.schema === dossierClaim ? { facts: [], people: [], not_found: ["Everything"] } : o.schema === reportsClaim ? {
      reports: [
        { about: "process", text: "The first call is about your own projects.", quote: "the first call was only about my projects", source_url: story },
        { about: "question", text: "This made-up report must not appear.", quote: "words that are not on the page", source_url: story },
      ], not_found: ["How long the final round takes"],
    } : o.schema === prepareClaim ? {
      focus: [{ topic: "API design", why: "The posting is about backend work, and your link shortener shows it.", level: "strong" }, { topic: "Docker", why: "The posting lists it, and your profile does not.", level: "learn" }],
      questions: [
        { kind: "technical", question: "How do the access rules in your link shortener work?", checks: "Whether you understand your own code", hints: ["Follow one request from start to end", "Say what happens for a user without access"], uses: "Link shortener" },
        { kind: "technical", question: "When would you add an index in PostgreSQL?", checks: "Database basics", hints: ["Compare reads and writes"], uses: null },
        { kind: "behavioral", question: "Tell me about a time you were stuck.", checks: "How you ask for help", hints: ["Say what you tried first"], uses: "Link shortener" },
        { kind: "company", question: "What would you like to learn at Kiran Systems?", checks: "Interest in the work", hints: ["Pick one thing from the posting"], uses: null },
      ],
      ask_them: ["What would I work on in the first month?", "Who reviews an intern's code?"],
      steps: [{ text: "Explain the link shortener out loud in two minutes", days_before: 1 }, { text: "Run one service in Docker", days_before: 2 }],
    } : null });
    await processOne(await signIn("worker", "worker"), { signingKey: SIGNING_KEY, claudeToken: "fake" }, { runClaude, getJson: async () => ({ status: 404, body: null }), getPageText: async (url) => ({ status: 200, text: url === story ? "Kiran Systems interview: the first call was only about my projects." : "Backend Engineering Intern" }) });
    // Arrives without a reload.
    const reports = panel.locator("section").filter({ has: page.getByRole("heading", { name: "Published by others" }) });
    const practice = panel.locator("section").filter({ has: page.getByRole("heading", { name: "Practice, suggested by Claude" }) });
    await expect(reports.getByText("The first call is about your own projects.")).toBeVisible();
    await expect(reports.getByText("Verified")).toBeVisible();
    await expect(panel.getByText("This made-up report must not appear.")).toHaveCount(0);
    await expect(practice.getByText("These are not questions the company is known to ask.")).toBeVisible();
    await expect(practice.getByText("Follow one request from start to end")).toBeHidden();
    await practice.getByText("Hints").first().click();
    await expect(practice.getByText("Follow one request from start to end")).toBeVisible();
    const step = panel.getByRole("checkbox", { name: "Run one service in Docker" });
    await step.check();
    await expect(step).toBeChecked();
    await page.screenshot({ path: "test-results/round.png" });
    await practice.evaluate((e) => e.scrollIntoView());
    await page.screenshot({ path: "test-results/practice.png" });

    await panel.getByRole("button", { name: "Edit" }).click();
    await panel.getByLabel("Link or place").fill("https://meet.example/abc");
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    await expect(panel.getByRole("link", { name: "meet.example/abc" })).toBeVisible();
    await panel.getByLabel("Result").selectOption("passed");
    await panel.getByLabel("Your own rating").selectOption("4");
    await panel.getByLabel("What to do better").fill("Draw the system first");
    await panel.getByLabel(/^Topics you found hard/).fill("Indexes, caching, indexes");
    await panel.getByRole("button", { name: "Save and mark as done" }).click();
    await expect(panel.getByRole("button", { name: "Prepare again" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Technical interview\s*Kiran Systems/ }).click();
    await expect(panel.getByLabel(/^Topics you found hard/)).toHaveValue("Indexes, caching");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Finished 1" })).toBeVisible();
    await expect(page.getByText("1 of 3 finished rounds.")).toBeVisible();

    await page.getByRole("button", { name: "Add a round" }).click();
    const form = page.getByRole("region", { name: "New round" });
    await form.getByLabel("Job").selectOption({ label: "Kiran Systems, Backend Engineering Intern" });
    await form.getByLabel("Kind").selectOption("hr");
    await form.getByLabel("Time in India").fill("11:00");
    await form.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText("Choose the date as well.")).toBeVisible();
    // A refused form keeps what was typed.
    await expect(form.getByLabel("Time in India")).toHaveValue("11:00");
    await form.getByLabel("Date").fill(new Date(Date.now() - 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
    await form.getByRole("button", { name: "Add", exact: true }).click();
    // It is in the past, so the panel opens on how it went.
    await expect(page.getByRole("dialog", { name: "HR interview" }).getByRole("heading", { level: 3 }).first()).toHaveText("How it went");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Write down how it went 1" })).toBeVisible();
    const calendar = page.getByRole("region", { name: "Calendar" });
    await page.screenshot({ path: "test-results/interviews.png" });
    const day = calendar.getByRole("button", { name: /1 round$/ }).first();
    await day.click();
    await expect(day).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("main").getByRole("listitem")).toHaveCount(1);
    await page.getByRole("button", { name: "Show all" }).click();
    await expect(page.locator("main").getByRole("listitem")).toHaveCount(3);
    await page.goto("/");
    await expect(page.getByRole("link", { name: /Kiran Systems .*Write down how it went: HR interview/ })).toBeVisible();
  });

  test("keeps files with a job, refuses a fake one, and deletes for good", async ({ page }) => {
    await page.goto("/jobs");
    await page.getByRole("button", { name: /Backend Engineering Intern\s*Kiran Systems/ }).click();
    const panel = page.getByRole("dialog", { name: "Backend Engineering Intern" });
    await expect(panel.getByRole("link", { name: /HR interview/ })).toBeVisible();
    const add = async (name: string, title: string, body: string) => {
      await panel.getByRole("button", { name: "Add a file" }).click();
      await panel.getByLabel("File, up to 10 MB").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(body) });
      await panel.getByLabel("Kind").last().selectOption("assignment");
      await panel.getByLabel("Name (optional)").fill(title);
      await panel.getByRole("button", { name: "Save file" }).click();
    };
    await add("fake.pdf", "Fake", "<script>alert(1)</script>");
    await expect(page.getByText("That file does not match its type.")).toBeVisible();
    await panel.getByRole("button", { name: "Close" }).last().click();
    await add("task.pdf", "Take-home: API/task", "%PDF-1.4 made up");
    const item = panel.getByRole("listitem").filter({ hasText: "Take-home: API/task" }).first();
    await expect(item.getByText(/^Assignment, 1 KB, added/)).toBeVisible();
    const href = (await item.getByRole("link").getAttribute("href"))!;
    const file = await page.request.get(href);
    expect(await file.text()).toBe("%PDF-1.4 made up");
    expect(file.headers()["content-disposition"]).toBe('attachment; filename="Take_home_API_task.pdf"');
    await item.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/documents.png" });
    await item.getByRole("button", { name: /^Delete/ }).click();
    await item.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(panel.getByText("Document deleted: Take-home: API/task")).toBeVisible();
    expect((await page.request.get(href)).status()).toBe(404);
  });

  test("completes a job added from an email with its posting", async ({ page }) => {
    await page.goto("/inbox");
    await page.getByRole("link", { name: "Backend Intern, Vayu Energy" }).click();
    const panel = page.getByRole("dialog", { name: "Backend Intern" });
    await expect(panel.getByText("The score needs the posting.")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Tailor for this job" })).toBeDisabled();
    await expect(panel.getByRole("link", { name: "Open application" })).toHaveCount(0);
    await page.screenshot({ path: "test-results/email-job.png" });
    await panel.getByRole("button", { name: "Paste the posting" }).click();
    const paste = page.getByRole("dialog", { name: "Paste the posting for Backend Intern" });
    await paste.getByLabel("Link").fill("https://vayu-energy.example/jobs/7");
    await paste.getByLabel("Posting text").fill("Backend Engineering Intern at Vayu Energy in Pune. You will build APIs in TypeScript and PostgreSQL for the metering team.");
    await paste.getByRole("button", { name: "Add posting" }).click();
    await expect(paste).toBeHidden();
    const runClaude: RunClaude = async (o) => {
      await o.onRecord?.({ company: "Vayu Energy", title: "Backend Engineering Intern", role_family: "backend", apply_url: "https://x.example", source_url: "https://x.example", location: "Pune", description: "Build APIs for the metering team." });
      return { usage: { model: "fake", turns: 1, input_tokens: 0, output_tokens: 0 }, output: { matches: [] } };
    };
    await processOne(await signIn("worker", "worker"), { signingKey: SIGNING_KEY, claudeToken: "fake" }, { runClaude, getJson: async () => ({ status: 404, body: null }), getPageText: async () => ({ status: 200, text: "Backend Engineering Intern" }) });
    // The same job now has its details, and keeps its stage.
    await expect(page.getByRole("dialog").getByRole("link", { name: "Open application" })).toHaveAttribute("href", "https://vayu-energy.example/jobs/7");
    await expect(page.getByRole("dialog").getByLabel("Stage")).toHaveValue("applied");
    await page.goto("/jobs");
    await expect(page.getByText("Vayu Energy")).toHaveCount(1);
  });

  test("uploads a file, refuses a fake one and archives", async ({ page }) => {
    await page.goto("/resumes");
    const add = async (name: string, title: string, body: string) => {
      await page.getByRole("button", { name: "Upload" }).click();
      const box = page.getByRole("dialog", { name: "Upload a resume" });
      await box.getByLabel("File").setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from(body) });
      await box.getByLabel("Name").fill(title);
      await box.getByRole("button", { name: "Upload" }).click();
      return box;
    };
    const box = await add("fake.pdf", "Fake", "<script>alert(1)</script>");
    await expect(page.getByText("That file is not a readable PDF or Word document.")).toBeVisible();
    await box.getByRole("button", { name: "Cancel" }).click();
    const title = `Old CV ${Date.now()}`;
    await add("My CV (1).pdf", title, "%PDF-1.4 made up");
    const item = page.getByRole("listitem").filter({ hasText: title });
    await expect(item).toBeVisible();
    await page.screenshot({ path: "test-results/resumes.png" });
    const file = await page.request.get((await item.getByRole("link", { name: "Download" }).getAttribute("href"))!);
    expect(await file.text()).toBe("%PDF-1.4 made up");
    expect(file.headers()["content-disposition"]).toBe('attachment; filename="My_CV_1.pdf"');
    await item.getByRole("button", { name: new RegExp(title) }).click();
    const panel = page.getByRole("dialog", { name: title });
    await panel.getByRole("button", { name: "Archive" }).click();
    await expect(panel.getByRole("button", { name: "Restore" })).toBeVisible();
    await panel.getByRole("button", { name: "Close" }).click();
    await expect(item).toHaveCount(0);
  });

  test("saves the profile and flags old scores", async ({ page }) => {
    await page.getByRole("link", { name: "Profile" }).click();
    await page.getByLabel("Headline").fill(`Final-year student ${Date.now()}`);
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile saved")).toBeVisible();
    await page.goto("/jobs");
    await expect(page.getByRole("button", { name: /^Score \d+ jobs?$/ })).toBeVisible();
  });

  test("exports CSV and works in dark mode", async ({ page }) => {
    const csv = await page.request.get("/api/export?format=csv");
    expect(csv.headers()["content-disposition"]).toContain("fairlead-");
    expect(await csv.text()).toContain('"Tarang AI"');
    await page.getByRole("button", { name: "Switch theme" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.goto("/board");
    await page.screenshot({ path: "test-results/board-dark.png" });
    await page.goto("/settings");
    await page.screenshot({ path: "test-results/settings-dark.png" });
  });
});
