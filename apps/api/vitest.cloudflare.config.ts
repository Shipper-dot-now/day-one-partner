import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { prepareHyperdriveTestDatabase } from "@dop/db/testing";
import { defineConfig } from "vitest/config";

/**
 * The API as a Cloudflare Worker, run in workerd (Cloudflare's runtime)
 * against a real Postgres: what `vitest.config.ts` tests on Node, through
 * the Worker's own entry point.
 */
export default defineConfig({
  plugins: [
    // Prepared here, on Node: global setup files load with the Workers
    // build of the Postgres driver once this plugin is in place.
    cloudflareTest(async () => {
      await prepareHyperdriveTestDatabase("api_cloudflare");
      return {
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            WEB_URL: "https://app.example.test",
            BETTER_AUTH_SECRET: "cloudflare-test-secret-0123456789abcdef",
            TOKEN_ENCRYPTION_KEY:
              "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
            STRIPE_SECRET_KEY: "sk_test_cloudflare",
            STRIPE_WEBHOOK_SECRET: "whsec_cloudflare_test",
            STRIPE_APP_INSTALL_URL:
              "https://marketplace.stripe.com/oauth/v2/authorize?client_id=ca_test",
            BILLING_WEBHOOK_SECRET: "whsec_cloudflare_billing",
            BILLING_PRICE_ID: "price_zero",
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
