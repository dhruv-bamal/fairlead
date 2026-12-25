import { expect, test, type Page } from "@playwright/test";
import type { RunClaude } from "../../apps/worker/src/claude.ts";
import { processOne } from "../../apps/worker/src/main.ts";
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
  for (const path of ["/", "/jobs", "/board", "/resumes", "/profile", "/settings"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
  const res = await request.get("/api/export?format=json", { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(await res.text()).not.toContain("Asha");
  expect((await request.get(`/api/resumes/${crypto.randomUUID()}`, { maxRedirects: 0 })).status()).toBe(307);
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
    await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText("Due now");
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
    await expect(page.getByRole("button", { name: /^Score \d jobs$/ })).toBeVisible();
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
