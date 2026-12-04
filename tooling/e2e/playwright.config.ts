import { testDatabaseUrl } from "@dop/db/testing";
import { defineConfig, devices } from "@playwright/test";

// Ports apart from `pnpm dev` (3000 and 3001), so both can run at once.
const API_PORT = 3201;
const WEB_PORT = 3200;
const WEB_URL = `http://localhost:${WEB_PORT}`;
const CI = Boolean(process.env.CI);
/** Shared by the dashboard's proxy and the API, as in production. */
const PROXY_SECRET = "e2e-proxy-secret-at-least-32-characters";

/** The API as it runs in production, against Stripe test-mode values. */
const apiEnv = {
  NODE_ENV: "test",
  PORT: String(API_PORT),
  LOG_LEVEL: "warn",
  DATABASE_URL: testDatabaseUrl("e2e"),
  WEB_URL,
  BETTER_AUTH_SECRET: "e2e-better-auth-secret-at-least-32-characters",
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  STRIPE_SECRET_KEY: "sk_test_e2e",
  STRIPE_WEBHOOK_SECRET: "whsec_e2e",
  STRIPE_APP_INSTALL_URL: "https://marketplace.stripe.com/oauth/v2/e2e",
  GOOGLE_CLIENT_ID: "e2e-google-client.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "e2e-google-secret",
  PROXY_SECRET,
  AUTOMATIC_PAYOUTS: "on",
};

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : "list",
  // A dev server compiles each page on its first visit.
  expect: { timeout: CI ? 5_000 : 15_000 },
  use: {
    baseURL: WEB_URL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      name: "api",
      command: "node prepare-database.ts && node ../../apps/api/src/index.ts",
      env: apiEnv,
      url: `http://localhost:${API_PORT}/health/ready`,
      reuseExistingServer: !CI,
      stdout: "pipe",
    },
    {
      name: "migration-worker",
      command: "node migration-worker.ts",
      env: apiEnv,
      url: "http://127.0.0.1:3202",
      reuseExistingServer: !CI,
      stdout: "pipe",
    },
    {
      // CI tests the production build (built with API_INTERNAL_URL pointing
      // here); locally a dev server saves a build per run.
      name: "web",
      command: CI
        ? `pnpm exec next start --port ${WEB_PORT}`
        : `pnpm exec next dev --port ${WEB_PORT}`,
      cwd: "../../apps/web",
      // The tests stand in for one reverse proxy by sending X-Forwarded-For.
      env: {
        API_INTERNAL_URL: `http://localhost:${API_PORT}`,
        PROXY_SECRET,
        TRUSTED_PROXY_HOPS: "1",
      },
      url: `${WEB_URL}/sign-in`,
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
  ],
});
