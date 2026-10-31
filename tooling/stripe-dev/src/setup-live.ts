import { createStripeClient } from "@dop/stripe";
import { setUpDeployed } from "./setup-deployed.ts";

// `pnpm stripe:setup:live acct_…`: sets up our live Stripe account for
// production (setup-deployed.ts) and writes what it needs to
// tooling/deploy/.env.production. Only runs when the live key there belongs
// to the account named.

const ENV_FILE = new URL("../../deploy/.env.production", import.meta.url);
const APP_URL = "https://app.dayonepartner.com";

function liveKey(): string {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  if (!key.startsWith("sk_live_")) {
    throw new Error(
      "Put the live secret key (sk_live_…) in tooling/deploy/.env.production as STRIPE_SECRET_KEY first",
    );
  }
  return key;
}

async function setUp(expectedAccount: string | undefined): Promise<void> {
  const stripe = createStripeClient(liveKey());
  const account = await stripe.accounts.retrieveCurrent();
  const name = account.settings?.dashboard.display_name ?? account.id;
  if (account.id !== expectedAccount) {
    throw new Error(
      `The key is for ${name} (${account.id}); run with that id to confirm: pnpm stripe:setup:live ${account.id}`,
    );
  }
  process.stdout.write(`Live mode of ${name}\n`);
  await setUpDeployed({
    stripe,
    appUrl: APP_URL,
    envFile: ENV_FILE,
    dashboardPath: "",
  });
}

try {
  await setUp(process.argv[2]);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
