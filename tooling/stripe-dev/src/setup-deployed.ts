import { readFileSync, writeFileSync } from "node:fs";
import type { Stripe } from "@dop/stripe";
import { setEnvValues } from "./env-file.ts";
import {
  ensureZeroPrice,
  limitPaymentMethods,
  setUpPortal,
} from "./stripe-account.ts";
import { APP_EVENTS, BILLING_EVENTS, ensureWebhook } from "./webhooks.ts";

const say = (line: string) => process.stdout.write(`${line}\n`);

/**
 * Sets up a deployed stage's Stripe account the way docs/billing.md and
 * docs/stripe-app.md describe, both webhooks pointing at `appUrl`, and
 * writes what the stage needs to its env file. Safe to run again: an
 * existing webhook keeps its secret.
 */
export async function setUpDeployed(input: {
  stripe: Stripe;
  appUrl: string;
  envFile: URL;
  /** Where Stripe's dashboard pages live: "" for live mode, "test/" for test. */
  dashboardPath: string;
}): Promise<void> {
  const { stripe, appUrl, envFile } = input;
  const envName = envFile.pathname.split("/").pop() ?? "the env file";

  const priceId = await ensureZeroPrice(stripe);
  say(`✓ $0 monthly price ${priceId}`);
  const portal = await setUpPortal(stripe);
  say(
    portal === "updated"
      ? "✓ Billing portal: new card, invoices, cancel"
      : `! Billing portal saved, but open https://dashboard.stripe.com/${input.dashboardPath}settings/billing/portal and click Save once`,
  );
  const methods = await limitPaymentMethods(stripe);
  say("✓ Payment methods: cards, Apple Pay, Google Pay and Link");
  if (methods.refused.length) {
    say(`! Stripe wouldn't turn off: ${methods.refused.join(", ")}`);
  }

  const billing = await ensureWebhook(stripe, {
    url: `${appUrl}/v1/webhooks/billing`,
    events: BILLING_EVENTS,
    fromInstalls: false,
    description: "Day One Partner: our billing of workspaces",
  });
  const installs = await ensureWebhook(stripe, {
    url: `${appUrl}/v1/webhooks/stripe`,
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
        : `✓ ${label} already existed; its secret in ${envName} is kept`,
    );
  }

  const values: Record<string, string> = {
    BILLING_PRICE_ID: priceId,
    BILLING_MODEL: "monthly_fee",
    BILLING_MONTHLY_FEE_USD: "49",
    BILLING_FREE_UP_TO_USD: "10000",
    BILLING_USAGE_BASIS: "total_revenue",
    ...(billing.secret && { BILLING_WEBHOOK_SECRET: billing.secret }),
    ...(installs.secret && { STRIPE_WEBHOOK_SECRET: installs.secret }),
  };
  writeFileSync(envFile, setEnvValues(readFileSync(envFile, "utf8"), values));
  say(`✓ ${envName}: ${Object.keys(values).join(", ")}`);
}
