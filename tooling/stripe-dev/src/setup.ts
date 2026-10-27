import { readFileSync, writeFileSync } from "node:fs";
import { createStripeClient } from "@dop/stripe";
import { setEnvValues } from "./env-file.ts";
import {
  ensureZeroPrice,
  limitPaymentMethods,
  setUpPortal,
} from "./stripe-account.ts";
import { listenSecret, testKey } from "./stripe-cli.ts";

// `pnpm stripe:setup`: sets up the Stripe account in .env.local, in test
// mode, the way docs/billing.md sets up production, and writes what the
// API and worker need back to .env.local. Safe to run again.

const ENV_FILE = new URL("../../../.env.local", import.meta.url);
const say = (line: string) => process.stdout.write(`${line}\n`);

async function setUp(): Promise<void> {
  const key = testKey();
  const stripe = createStripeClient(key);
  const account = await stripe.accounts.retrieveCurrent();
  say(`Test mode of ${account.settings?.dashboard.display_name ?? account.id}`);

  const priceId = await ensureZeroPrice(stripe);
  say(`✓ $0 monthly price ${priceId}`);

  const portal = await setUpPortal(stripe);
  say(
    portal === "updated"
      ? "✓ Billing portal: new card, invoices, cancel"
      : "! Billing portal saved, but Stripe needs it made the default once: open https://dashboard.stripe.com/test/settings/billing/portal and click Save",
  );

  const methods = await limitPaymentMethods(stripe);
  say(
    `✓ Payment methods: cards, Apple Pay, Google Pay and Link${
      methods.turnedOff.length
        ? ` (turned off ${methods.turnedOff.join(", ")})`
        : ""
    }`,
  );
  if (methods.refused.length) {
    say(`! Stripe wouldn't turn off: ${methods.refused.join(", ")}`);
  }

  // One `stripe listen` forwards both webhooks, signed with one secret.
  const secret = listenSecret(key);
  const values = {
    STRIPE_WEBHOOK_SECRET: secret,
    BILLING_WEBHOOK_SECRET: secret,
    BILLING_PRICE_ID: priceId,
    BILLING_MODEL: "monthly_fee",
    BILLING_MONTHLY_FEE_USD: "49",
    BILLING_FREE_UP_TO_USD: "10000",
    BILLING_USAGE_BASIS: "affiliate_revenue",
  };
  writeFileSync(ENV_FILE, setEnvValues(readFileSync(ENV_FILE, "utf8"), values));
  say(`✓ .env.local: ${Object.keys(values).join(", ")}`);
  say("\nNext: run `pnpm stripe:listen` beside `pnpm dev`.");
}

try {
  await setUp();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
