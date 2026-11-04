import { createDb, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, hashIp } from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { sale } from "../test/initial-rate-fixtures.ts";
import { chargebeeCharge } from "../test/stripe-objects.ts";

// A program as imported from FirstPromoter: 50% of the first
// payment, then 30% for as long as the customer pays. Chargebee charges the
// card through Stripe, so the payment itself earns, at the rate for where it
// falls in the customer's Stripe payment history.

const url = inject("databaseUrl");
const { db, close } = createDb(url);
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(close);

const PAID_AT = 1_790_000_100;
const DAY = 86_400;
/** The Chargebee payment being earned on, as Stripe's history lists it. */
const thisPayment = sale("ch_1", PAID_AT, {
  amount: 9_900,
  amount_captured: 9_900,
  payment_intent: { id: "pi_cb", capture_method: "automatic" },
});

/** Stripe: the customer's payment history, with no invoice or Checkout. */
function stripeWith(history: ReturnType<typeof sale>[]) {
  return fakeStripe(({ path }) => ({
    status: 200,
    body: stripeList(path === "/v1/charges" ? history : []),
  }))("rk_live_tidewren");
}

/** A FirstPromoter customer, imported and activated at the switch. */
async function importedCustomer() {
  const seeded = await seedProgram(db, {
    program: {
      commissionBasisPoints: 3_000,
      commissionDuration: "lifetime",
      commissionInitialBasisPoints: 5_000,
      commissionInitialPayments: 1,
    },
  });
  await db.insert(referrals).values({
    workspaceId: seeded.workspaceId,
    programId: seeded.program.id,
    affiliateId: seeded.affiliate.id,
    livemode: false,
    stripeCustomerId: "cus_1",
    source: "import",
    importedCutoverAt: new Date((PAID_AT - DAY) * 1000),
    importedHistoryKnown: false,
  });
}

async function chargebeePays(history: ReturnType<typeof sale>[]) {
  const event = await storeEvent(db, {
    type: "charge.succeeded",
    object: chargebeeCharge(),
  });
  const outcome = await processStripeEvent(
    { db, logger, hashIp, stripeFor: async () => stripeWith(history) },
    event.id,
  );
  expect(outcome).toBe("processed");
  return allCommissions(db);
}

it("earns the recurring 30% on a long-time customer's next Chargebee payment", async () => {
  await importedCustomer();
  const earlier = sale("ch_before", PAID_AT - 30 * DAY);
  expect(await chargebeePays([thisPayment, earlier])).toMatchObject([
    { stripePaymentIntentId: "pi_cb", baseAmount: 9_900n, amount: 2_970n },
  ]);
});

it("earns the first-payment 50% when it's the customer's first", async () => {
  await importedCustomer();
  expect(await chargebeePays([thisPayment])).toMatchObject([
    { stripePaymentIntentId: "pi_cb", amount: 4_950n },
  ]);
});
