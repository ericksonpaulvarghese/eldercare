import { defineConfig, devices } from "@playwright/test";
import { BASE_URL } from "./env";

// End-to-end tests against a running web app and a local Supabase (supabase start).
// They expect a freshly reset database: run `pnpm exec supabase db reset` first.
export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  globalSetup: "./global-setup.ts",
  use: {
    baseURL: BASE_URL,
    ...devices["Desktop Chrome"],
    screenshot: "only-on-failure",
    trace: "off",
  },
  webServer: process.env.E2E_NO_SERVER
    ? undefined
    : {
        command: "pnpm --filter web start",
        cwd: "..",
        url: `${BASE_URL}/login`,
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
