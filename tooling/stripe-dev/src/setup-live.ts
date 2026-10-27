import { readFileSync, writeFileSync } from "node:fs";
import { createStripeClient } from "@dop/stripe";
import { setEnvValues } from "./env-file.ts";
import {
  ensureZeroPrice,
  limitPaymentMethods,
  setUpPortal,
} from "./stripe-account.ts";
import { APP_EVENTS, BILLING_EVENTS, ensureWebhook } from "./webhooks.ts";

// `pnpm stripe:setup:live acct_…`: sets up our live Stripe account the way
// docs/billing.md and docs/stripe-app.md describe, both webhooks included,
// and writes what production needs to tooling/deploy/.env.production. Only
// runs when the live key there belongs to the account named. Safe to run
// again: an existing webhook keeps its secret.

const ENV_FILE = new URL("../../deploy/.env.production", import.meta.url);
const APP_URL = "https://app.dayonepartner.com";
const say = (line: string) => process.stdout.write(`${line}\n`);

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
  say(`Live mode of ${name}`);

  const priceId = await ensureZeroPrice(stripe);
  say(`✓ $0 monthly price ${priceId}`);
  const portal = await setUpPortal(stripe);
  say(
    portal === "updated"
      ? "✓ Billing portal: new card, invoices, cancel"
      : "! Billing portal saved, but open https://dashboard.stripe.com/settings/billing/portal and click Save once",
  );
  const methods = await limitPaymentMethods(stripe);
  say("✓ Payment methods: cards, Apple Pay, Google Pay and Link");
  if (methods.refused.length) {
    say(`! Stripe wouldn't turn off: ${methods.refused.join(", ")}`);
  }

  const billing = await ensureWebhook(stripe, {
    url: `${APP_URL}/v1/webhooks/billing`,
    events: BILLING_EVENTS,
    fromInstalls: false,
    description: "Day One Partner: our billing of workspaces",
  });
  const installs = await ensureWebhook(stripe, {
    url: `${APP_URL}/v1/webhooks/stripe`,
    events: APP_EVENTS,
    fromInstalls: true,
    description: "Day One Partner: events from accounts that installed the app",
  });
  for (const [label, { secret }] of [
    ["Billing webhook", billing],
    ["App webhook", installs],
  ] as const) {
    say(
      secret
        ? `✓ ${label} created`
        : `✓ ${label} already existed; its secret in .env.production is kept`,
    );
  }

  const values: Record<string, string> = {
    BILLING_PRICE_ID: priceId,
    BILLING_MODEL: "monthly_fee",
    BILLING_MONTHLY_FEE_USD: "49",
    BILLING_FREE_UP_TO_USD: "10000",
    BILLING_USAGE_BASIS: "affiliate_revenue",
    ...(billing.secret && { BILLING_WEBHOOK_SECRET: billing.secret }),
    ...(installs.secret && { STRIPE_WEBHOOK_SECRET: installs.secret }),
  };
  writeFileSync(ENV_FILE, setEnvValues(readFileSync(ENV_FILE, "utf8"), values));
  say(`✓ .env.production: ${Object.keys(values).join(", ")}`);
}

try {
  await setUp(process.argv[2]);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
