import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["packages/**/*.test.ts", "apps/**/*.test.ts"] } },
      // Needs `npx supabase start`. Files share one database, so they run one at a time.
      { test: { name: "db", include: ["tests/db/**/*.test.ts"], fileParallelism: false, testTimeout: 15000, hookTimeout: 30000 } },
    ],
  },
});
