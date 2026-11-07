import {
  affiliateCommissionRules,
  commissionColumns,
  commissions,
  createDb,
  type programs,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  netOf,
} from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import {
  invoice,
  invoicePayment,
  refund,
  renewal,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(close);

/** When the fixtures' first invoice (in_1) was paid. */
const PAID_AT = new Date(invoice().status_transitions.paid_at * 1000);
const DAY_MS = 24 * 60 * 60 * 1000;

type Seeded = Awaited<ReturnType<typeof seedProgram>>;

/** 20% for life, or 30% once the affiliate has two paying customers. */
const twoForThirty: Partial<typeof programs.$inferInsert> = {
  commissionDuration: "lifetime",
  commissionTiers: [{ customers: 2, basisPoints: 3_000 }],
};

/** A customer credited to the affiliate the day before in_1 was paid. */
async function credit(seeded: Seeded, customer: string) {
  await db.insert(referrals).values({
    workspaceId: seeded.workspaceId,
    programId: seeded.program.id,
    affiliateId: seeded.affiliate.id,
    livemode: false,
    stripeCustomerId: customer,
    source: "manual",
    referredAt: new Date(PAID_AT.getTime() - DAY_MS),
  });
}

/** A customer a former platform says paid, imported in the given mode. */
async function imported(seeded: Seeded, customer: string, livemode = false) {
  await db.insert(referrals).values({
    workspaceId: seeded.workspaceId,
    programId: seeded.program.id,
    affiliateId: seeded.affiliate.id,
    livemode,
    stripeCustomerId: customer,
    source: "import",
    importedCutoverAt: new Date(PAID_AT.getTime() - 2 * DAY_MS),
    importedFirstPaidAt: new Date(PAID_AT.getTime() - 30 * DAY_MS),
    importedCommissioned: 1,
  });
}

const paidBy = (customer: string, id: string) =>
  invoice({ id, customer, customer_email: `${customer}@example.com` });

describe("performance tiers", () => {
  it("pays the base rate below the first tier and the tier's rate from it on", async () => {
    const seeded = await seedProgram(db, { program: twoForThirty });
    await credit(seeded, "cus_1");
    await credit(seeded, "cus_2");

    await deliver(db, "invoice.paid", paidBy("cus_1", "in_1"));
    // The second customer's own payment brings the affiliate to the tier.
    await deliver(db, "invoice.paid", paidBy("cus_2", "in_2"));
    // A renewal by the first customer earns at the tier too.
    await deliver(db, "invoice.paid", {
      ...renewal("in_3", 1),
      customer: "cus_1",
    });

    const earned = await allCommissions(db);
    expect(earned.map((row) => row.amount)).toEqual([980n, 1_470n, 1_470n]);
    expect(earned[0]?.rule).toEqual({
      reward: { type: "percentage", basisPoints: 2_000 },
      duration: { type: "lifetime" },
    });
    expect(earned[1]?.rule).toEqual({
      reward: { type: "percentage", basisPoints: 3_000 },
      duration: { type: "lifetime" },
      tier: {
        customers: 2,
        basisPoints: 3_000,
        payingCustomers: 2,
        baseBasisPoints: 2_000,
      },
    });
  });

  it("doesn't count a customer whose commissions were all rejected", async () => {
    const seeded = await seedProgram(db, { program: twoForThirty });
    await credit(seeded, "cus_1");
    await credit(seeded, "cus_2");
    await deliver(db, "invoice.paid", paidBy("cus_1", "in_1"));
    await db
      .update(commissions)
      .set({ review: "rejected", reviewedAt: new Date() })
      .where(eq(commissions.stripeInvoiceId, "in_1"));

    await deliver(db, "invoice.paid", paidBy("cus_2", "in_2"));

    const earned = await allCommissions(db);
    expect(earned.map((row) => row.amount)).toEqual([980n, 980n]);
    expect(earned[1]?.rule).not.toHaveProperty("tier");
  });

  it("doesn't count a customer whose only commission was fully refunded", async () => {
    const seeded = await seedProgram(db, { program: twoForThirty });
    await credit(seeded, "cus_1");
    await credit(seeded, "cus_2");
    await deliver(db, "invoice.paid", paidBy("cus_1", "in_1"));
    await deliver(db, "invoice_payment.paid", invoicePayment("in_1", "pi_1"));
    await deliver(db, "refund.created", refund({ payment_intent: "pi_1" }));
    const [refunded] = await allCommissions(db);
    if (!refunded) throw new Error("nothing earned");
    expect(await netOf(db, refunded.id)).toBe(0n);

    await deliver(db, "invoice.paid", paidBy("cus_2", "in_2"));

    const earned = await allCommissions(db);
    expect(earned.map((row) => row.amount)).toEqual([980n, 980n]);
    expect(earned[1]?.rule).not.toHaveProperty("tier");
  });

  it("counts imported customers who paid, in the same mode only", async () => {
    const seeded = await seedProgram(db, { program: twoForThirty });
    await imported(seeded, "cus_live", true);
    await credit(seeded, "cus_1");
    await deliver(db, "invoice.paid", paidBy("cus_1", "in_1"));

    await imported(seeded, "cus_old");
    await credit(seeded, "cus_2");
    await deliver(db, "invoice.paid", paidBy("cus_2", "in_2"));

    const earned = await allCommissions(db);
    // Test mode: 1 paying customer, then 3 (cus_old, cus_1, cus_2).
    expect(earned.map((row) => row.amount)).toEqual([980n, 1_470n]);
    expect(earned[1]?.rule).toMatchObject({ tier: { payingCustomers: 3 } });
  });

  it("ignores the program's tiers for an affiliate on a custom rate", async () => {
    const seeded = await seedProgram(db, {
      program: {
        commissionDuration: "lifetime",
        commissionTiers: [{ customers: 1, basisPoints: 5_000 }],
      },
    });
    await db.insert(affiliateCommissionRules).values({
      workspaceId: seeded.workspaceId,
      affiliateId: seeded.affiliate.id,
      ...commissionColumns({
        reward: { type: "percentage", basisPoints: 3_000 },
        duration: { type: "lifetime" },
      }),
    });
    await deliver(
      db,
      "checkout.session.completed",
      subscriptionCheckout(seeded.click.id),
    );
    await deliver(db, "invoice.paid", invoice());

    const [commission] = await allCommissions(db);
    expect(commission?.amount).toBe(1_470n);
    expect(commission?.rule).not.toHaveProperty("tier");
  });
});

describe("performance tiers with an initial rate", () => {
  const AT = 1_790_000_000;
  const stripe = () =>
    historyStripe({
      charges: [sale("ch_second", AT + 60), sale("ch_first", AT)],
      invoices: { in_1: ["ch_first"], in_2: ["ch_second"] },
    });
  async function send(type: string, object: Record<string, unknown>) {
    const event = await storeEvent(db, { type, object });
    await processStripeEvent(
      { db, logger, hashIp, stripeFor: async () => stripe() },
      event.id,
    );
  }
  const paid = (id: string, at: number, intent: string) =>
    invoice({
      id,
      payment_intent: intent,
      status_transitions: { paid_at: at },
    });

  it("still pays the initial rate on a customer's first payments", async () => {
    const seeded = await seedProgram(db, {
      program: {
        commissionDuration: "lifetime",
        commissionInitialBasisPoints: 5_000,
        commissionInitialPayments: 1,
        commissionTiers: [{ customers: 1, basisPoints: 3_000 }],
      },
    });
    await send(
      "checkout.session.completed",
      subscriptionCheckout(seeded.click.id),
    );
    await send("invoice.paid", paid("in_1", AT, "pi_ch_first"));
    await send("invoice.paid", paid("in_2", AT + 60, "pi_ch_second"));

    const earned = await allCommissions(db);
    // 50% initially, then the tier's 30% rather than the base 20%.
    expect(earned.map((row) => row.amount)).toEqual([2_450n, 1_470n]);
    expect(earned[0]?.rule).toMatchObject({
      reward: { type: "percentage", basisPoints: 3_000 },
      initialReward: { basisPoints: 5_000, payments: 1 },
      tier: { customers: 1, payingCustomers: 1 },
    });
  });
});
