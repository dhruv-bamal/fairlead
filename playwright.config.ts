import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

if (existsSync(".env.e2e.local")) process.loadEnvFile(".env.e2e.local");
const base = process.env.E2E_BASE_URL ?? "http://localhost:3000";
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  workers: 1, // The tests share one owner account and one database.
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  // Locally this starts a separate, empty Chrome profile. CI uses the bundled browser.
  // Without Chrome, set E2E_BROWSER to the program file of another Chromium browser, such as Brave.
  use: { ...(!process.env.CI && (process.env.E2E_BROWSER ? { launchOptions: { executablePath: process.env.E2E_BROWSER } } : { channel: "chrome" })), baseURL: base, viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  webServer: { command: "npm run start -w @fairlead/web", url: `${base}/login`, reuseExistingServer: !process.env.CI, timeout: 60_000 },
});
