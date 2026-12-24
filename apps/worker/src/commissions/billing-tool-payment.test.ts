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
  invoice,
  invoicePayment,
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

describe("a capture processed before its referral", () => {
  it("replays the first standalone capture before a later invoice and its partial refund once", async () => {
    const { click } = await seedProgram(db, {
      program: { commissionDuration: "once" },
    });
    const { stripeFor } = stripeSaying("payment");
    await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
    await deliver(
      db,
      "refund.created",
      refund({ payment_intent: "pi_cb", amount: 2_500 }),
    );
    await deliver(
      db,
      "invoice.paid",
      invoice({ status_transitions: { paid_at: 1_790_000_200 } }),
    );
    const customer = {
      id: "cus_1",
      created: 1_790_000_000,
      metadata: { dop_referral: click.id },
    };
    await deliverWith(stripeFor, "customer.created", customer);
    await deliverWith(stripeFor, "customer.updated", customer);
    const rows = await allCommissions(db);
    expect(rows).toMatchObject([
      { stripePaymentIntentId: "pi_cb", amount: 1_980n },
    ]);
    expect(await netOf(db, rows[0]?.id ?? "")).toBe(1_480n);
  });

  it.each(["invoice", "checkout"] as const)(
    "leaves a stored %s charge to its own event",
    async (made) => {
      const { click } = await seedProgram(db);
      const { stripeFor, asked } = stripeSaying(made);
      await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
      await deliverWith(
        stripeFor,
        "checkout.session.completed",
        subscriptionCheckout(click.id),
      );
      expect(asked.count).toBe(2);
      expect(await allCommissions(db)).toEqual([]);
    },
  );
});

it("keeps a locally linked invoice out of standalone replay", async () => {
  const { click } = await seedProgram(db, {
    program: { commissionDuration: "lifetime" },
  });
  const { stripeFor, asked } = stripeSaying("payment");
  await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
  await deliver(db, "invoice_payment.paid", invoicePayment("in_1", "pi_cb"));
  await deliver(db, "invoice.paid", invoice());
  await deliverWith(
    stripeFor,
    "checkout.session.completed",
    subscriptionCheckout(click.id),
  );
  expect(await allCommissions(db)).toMatchObject([
    { stripeInvoiceId: "in_1", amount: 980n },
  ]);
  expect(asked.count).toBe(0);
});

it("replays expanded customer and refund references before a smaller invoice", async () => {
  const { click } = await seedProgram(db, {
    program: { commissionDuration: "once" },
  });
  const { stripeFor } = stripeSaying("payment");
  await deliver(
    db,
    "refund.created",
    refund({ payment_intent: { id: "pi_cb" }, amount: 1234 }),
  );
  await deliverWith(
    stripeFor,
    "charge.succeeded",
    chargebeeCharge({
      customer: { id: "cus_1" },
      payment_intent: { id: "pi_cb" },
      amount_captured: 8125,
    }),
  );
  await deliver(
    db,
    "invoice.paid",
    invoice({ status_transitions: { paid_at: 1790000200 } }),
  );
  await deliverWith(
    stripeFor,
    "checkout.session.completed",
    subscriptionCheckout(click.id),
  );
  const rows = await allCommissions(db);
  expect(rows).toMatchObject([
    { stripePaymentIntentId: "pi_cb", amount: 1625n },
  ]);
  expect(await netOf(db, rows[0]?.id ?? "")).toBe(1378n);
});

it.each(["before", "after"])(
  "honors a failed refund received before its creation %s late credit",
  async (order) => {
    const { click } = await seedProgram(db);
    const { stripeFor } = stripeSaying("payment");
    await deliverWith(stripeFor, "charge.succeeded", chargebeeCharge());
    const credit = () =>
      deliverWith(
        stripeFor,
        "checkout.session.completed",
        subscriptionCheckout(click.id),
      );
    if (order === "after") await credit();
    const object = refund({ payment_intent: "pi_cb", amount: 3311 });
    await deliver(db, "refund.failed", { ...object, status: "failed" });
    await deliver(db, "refund.created", { ...object, status: "pending" });
    if (order === "before") await credit();
    await deliver(db, "refund.created", { ...object, status: "pending" });
    const [row] = await allCommissions(db);
    expect(await netOf(db, row?.id ?? "")).toBe(1980n);
  },
);
