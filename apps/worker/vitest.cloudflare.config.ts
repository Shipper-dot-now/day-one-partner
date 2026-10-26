import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { prepareHyperdriveTestDatabase } from "@dop/db/testing";
import { defineConfig } from "vitest/config";

/**
 * The worker as a Cloudflare Worker, run in workerd (Cloudflare's runtime)
 * against a real Postgres, with its cron and its queue: wake-ups it sends
 * are delivered back to its own consumer, as in production.
 */
export default defineConfig({
  plugins: [
    // Prepared here, on Node: global setup files load with the Workers
    // build of the Postgres driver once this plugin is in place.
    cloudflareTest(async () => {
      await prepareHyperdriveTestDatabase("worker_cloudflare");
      return {
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            WEB_URL: "https://app.example.test",
            TOKEN_ENCRYPTION_KEY:
              "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
            STRIPE_SECRET_KEY: "sk_test_cloudflare",
            ENCHARGE_API_KEY: "encharge-test-key",
            EMAIL_FROM_ADDRESS: "hello@example.test",
            LOG_LEVEL: "silent",
          },
        },
      };
    }),
  ],
  test: {
    include: ["src/**/*.cloudflare.test.ts"],
    // workerd runs slower while the other suites run alongside it.
    testTimeout: 20_000,
  },
});
