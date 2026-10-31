import { createStripeClient } from "@dop/stripe";
import { setUpDeployed } from "./setup-deployed.ts";

// `pnpm stripe:setup:staging`: sets up the test mode of the Stripe account
// in tooling/deploy/.env.staging for staging (setup-deployed.ts), webhooks
// pointing at its APP_DOMAIN or dop-web-staging.<WORKERS_SUBDOMAIN>, and
// writes what staging needs back to that file.

const ENV_FILE = new URL("../../deploy/.env.staging", import.meta.url);

function testKey(): string {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  if (!key.startsWith("sk_test_")) {
    throw new Error(
      "Put a test-mode secret key (sk_test_…) in tooling/deploy/.env.staging as STRIPE_SECRET_KEY first: staging never touches live money",
    );
  }
  return key;
}

function appUrl(): string {
  const domain = (process.env.APP_DOMAIN ?? "").trim();
  if (domain) return `https://${domain}`;
  const subdomain = (process.env.WORKERS_SUBDOMAIN ?? "").trim();
  if (!subdomain.endsWith(".workers.dev")) {
    throw new Error(
      "Set WORKERS_SUBDOMAIN in tooling/deploy/.env.staging, e.g. dayonepartner.workers.dev",
    );
  }
  return `https://dop-web-staging.${subdomain}`;
}

async function setUp(): Promise<void> {
  const stripe = createStripeClient(testKey());
  const account = await stripe.accounts.retrieveCurrent();
  const url = appUrl();
  process.stdout.write(
    `Test mode of ${account.settings?.dashboard.display_name ?? account.id}, for ${url}\n`,
  );
  await setUpDeployed({
    stripe,
    appUrl: url,
    envFile: ENV_FILE,
    dashboardPath: "test/",
  });
}

try {
  await setUp();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
