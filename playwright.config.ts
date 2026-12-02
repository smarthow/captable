import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 3000);
const baseURL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;
const isCI = !!process.env.CI;

/**
 * E2E suite. Requires a migrated Postgres in DATABASE_URL; the global setup
 * seeds the fictional scenarios from `e2e/fixtures/scenarios.ts`.
 *
 * - Locally `pnpm e2e` starts `next dev` (or reuses a running server).
 * - In CI (the `e2e` job of ci.yml) the app is built and served with
 *   `next start`, unless `E2E_SKIP_BUILD=1` says a build already exists.
 */
export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: isCI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: isCI
    ? [
        ["github"],
        ["html", { open: "never", outputFolder: "playwright-report" }],
      ]
    : [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      testMatch: /specs\/.*\.e2e\.ts/,
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: isCI
          ? `${
              process.env.E2E_SKIP_BUILD === "1" ? "" : "pnpm build && "
            }pnpm start --port ${PORT}`
          : `pnpm dev --port ${PORT}`,
        url: `${baseURL}/login`,
        reuseExistingServer: !isCI,
        // Includes `next build` in CI.
        timeout: isCI ? 900_000 : 180_000,
        stdout: "pipe",
        // `next build` runs inside the web server command in CI and needs
        // more heap than Node's default on GitHub runners.
        env: {
          NODE_OPTIONS: process.env.NODE_OPTIONS ?? "--max-old-space-size=6144",
        },
      },
});
