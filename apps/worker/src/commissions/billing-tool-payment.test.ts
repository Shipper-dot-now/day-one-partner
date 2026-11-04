import { createDb } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import type { Stripe } from "@dop/stripe";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  netOf,
} from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import {
  chargebeeCharge,
  refund,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

// Chargebee bills the customer and charges their card through Stripe:
// Stripe sees a payment, never a Stripe invoice. The payment itself earns.

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 10 });
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** What Stripe says made the payment, counting the questions asked. */
function stripeSaying(made: "invoice" | "checkout" | "payment") {
  const asked = { count: 0 };
  const list = (kind: typeof made) => () => {
    asked.count++;
    return Promise.resolve({
      data: made === kind ? [{ invoice: "in_1" }] : [],
    });
  };
  const stripe = {
    invoicePayments: { list: list("invoice") },
    checkout: { sessions: { list: list("checkout") } },
  } as unknown as Stripe;
  return { stripeFor: () => Promise.resolve(stripe), asked };
}

async function deliverWith(
  stripeFor: () => Promise<Stripe>,
  type: string,
  object: Record<string, unknown>,
) {
  const event = await storeEvent(db, { type, object });
  const outcome = await processStripeEvent(
    { db, logger, hashIp, stripeFor },
    event.id,
  );
  if (outcome !== "processed") throw new Error(`event ${type}: ${outcome}`);
}

/** A customer an affiliate referred, at a 20% commission. */
async function referredCustomer() {
  const { click } = await seedProgram(db);
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(click.id),
  );
}

describe("payments a billing tool made through Stripe", () => {
  it("earn on the amount charged, kept for refunds by their payment", async () => {
    await referredCustomer();
    const { stripeFor } = stripeSaying("payment");
    await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
    const [commission] = await allCommissions(db);
    expect(commission).toMatchObject({
      stripeInvoiceId: null,
      stripePaymentIntentId: "pi_cb",
      stripeCustomerId: "cus_1",
      paidAmount: 9_900n,
      baseAmount: 9_900n,
      amount: 1_980n,
    });
  });

  it("earn once, whichever payment events report them", async () => {
    await referredCustomer();
    const { stripeFor } = stripeSaying("payment");
    await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
    await deliverWith(stripeFor, "charge.captured", chargebeeCharge());
    expect(await allCommissions(db)).toHaveLength(1);
  });

  it("are taken back by a refund, even one handled first", async () => {
    await referredCustomer();
    const { stripeFor } = stripeSaying("payment");
    await deliver(
      db,
      "refund.created",
      refund({ payment_intent: "pi_cb", amount: 9_900 }),
    );
    await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
    const [commission] = await allCommissions(db);
    if (!commission) throw new Error("nothing earned");
    expect(await netOf(db, commission.id)).toBe(0n);
  });

  it("leave a Stripe invoice's payment to the invoice", async () => {
    await referredCustomer();
    const { stripeFor } = stripeSaying("invoice");
    await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
    expect(await allCommissions(db)).toEqual([]);
  });

  it("leave a Checkout payment to its checkout", async () => {
    await referredCustomer();
    const { stripeFor } = stripeSaying("checkout");
    await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
    expect(await allCommissions(db)).toEqual([]);
  });

  it("don't count a payment that's only authorized", async () => {
    await referredCustomer();
    const { stripeFor, asked } = stripeSaying("payment");
    await deliverWith(
      stripeFor,
      "charge.succeeded",
      chargebeeCharge({ captured: false, amount_captured: 0 }),
    );
    expect(await allCommissions(db)).toEqual([]);
    expect(asked.count).toBe(0);
  });

  it("aren't looked up for customers nobody referred", async () => {
    await seedProgram(db);
    const { stripeFor, asked } = stripeSaying("payment");
    await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
    expect(await allCommissions(db)).toEqual([]);
    expect(asked.count).toBe(0);
  });
});
