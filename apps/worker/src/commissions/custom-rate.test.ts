import { type CommissionRule, money } from "@dop/core";
import { affiliateCommissionRules, commissionColumns, createDb } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, deliver, hashIp } from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import {
  invoice,
  renewal,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(close);

/** The program pays 20% for as long as the customer pays. */
async function referred() {
  const seeded = await seedProgram(db, {
    program: { commissionDuration: "lifetime" },
  });
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(seeded.click.id),
  );
  return seeded;
}

async function customRate(
  seeded: Awaited<ReturnType<typeof seedProgram>>,
  rule: CommissionRule,
) {
  await db.insert(affiliateCommissionRules).values({
    workspaceId: seeded.workspaceId,
    affiliateId: seeded.affiliate.id,
    ...commissionColumns(rule),
  });
}

const thirtyPercentLifetime: CommissionRule = {
  reward: { type: "percentage", basisPoints: 3_000 },
  duration: { type: "lifetime" },
};

describe("custom rates", () => {
  it("earns at the affiliate's custom rate and keeps it with the commission", async () => {
    const seeded = await referred();
    await customRate(seeded, thirtyPercentLifetime);
    await deliver(db, "invoice.paid", invoice());

    const [commission] = await allCommissions(db);
    expect(commission?.amount).toBe(1_470n);
    expect(commission?.rule).toEqual({
      reward: { type: "percentage", basisPoints: 3_000 },
      duration: { type: "lifetime" },
    });
  });

  it("pays a flat custom rate on a percentage program", async () => {
    const seeded = await referred();
    await customRate(seeded, {
      reward: { type: "flat", amount: money(500n, "USD") },
      duration: { type: "once" },
    });
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "invoice.paid", renewal("in_2", 1));

    const earned = await allCommissions(db);
    expect(earned.map((row) => row.amount)).toEqual([500n]);
    expect(earned[0]?.rule).toMatchObject({
      reward: { type: "flat", amount: "500", currency: "USD" },
    });
  });

  it("goes back to the program's rate once the custom rate is removed", async () => {
    const seeded = await referred();
    await customRate(seeded, thirtyPercentLifetime);
    await deliver(db, "invoice.paid", invoice());
    await db
      .delete(affiliateCommissionRules)
      .where(eq(affiliateCommissionRules.affiliateId, seeded.affiliate.id));
    await deliver(db, "invoice.paid", renewal("in_2", 1));

    const earned = await allCommissions(db);
    expect(earned.map((row) => row.amount)).toEqual([1_470n, 980n]);
    expect(earned[1]?.rule).toMatchObject({
      reward: { type: "percentage", basisPoints: 2_000 },
    });
  });
});

describe("a custom rate with an initial rate", () => {
  const AT = 1_790_000_000;
  const stripe = () =>
    historyStripe({
      charges: [sale("ch_second", AT + 60), sale("ch_first", AT)],
      invoices: { in_1: ["ch_first"], in_2: ["ch_second"] },
    });
  const paid = (id: string, at: number, intent: string) =>
    invoice({
      id,
      payment_intent: intent,
      status_transitions: { paid_at: at },
    });
  async function send(type: string, object: Record<string, unknown>) {
    const event = await storeEvent(db, { type, object });
    await processStripeEvent(
      { db, logger, hashIp, stripeFor: async () => stripe() },
      event.id,
    );
  }

  it("verifies sale order even though the program has no initial rate", async () => {
    const seeded = await seedProgram(db, {
      program: { commissionDuration: "lifetime" },
    });
    await customRate(seeded, {
      reward: { type: "percentage", basisPoints: 2_000 },
      duration: { type: "lifetime" },
      initialReward: { basisPoints: 5_000, payments: 1 },
    });
    await send(
      "checkout.session.completed",
      subscriptionCheckout(seeded.click.id),
    );
    // Delivered out of order: the sale order, not arrival, picks the rate.
    await send("invoice.paid", paid("in_2", AT + 60, "pi_ch_second"));
    await send("invoice.paid", paid("in_1", AT, "pi_ch_first"));

    const earned = await allCommissions(db);
    expect(earned.map((row) => row.amount)).toEqual([2_450n, 980n]);
    expect(earned[0]?.rule).toMatchObject({
      initialReward: { basisPoints: 5_000, payments: 1 },
    });
  });
});
