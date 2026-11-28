import { createDb, session, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  ledgerOf,
} from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import {
  invoice,
  renewal,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 10 });
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** A program whose customer cus_1 was referred through the seeded click. */
async function referredCustomer(
  options: Parameters<typeof seedProgram>[1] = {},
) {
  const seeded = await seedProgram(db, options);
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(seeded.click.id),
  );
  return seeded;
}

describe("earning commissions", () => {
  it("earns the program's share of what the customer paid, before tax", async () => {
    const { affiliate } = await referredCustomer();
    await deliver(db, "invoice.paid", invoice());

    const [commission] = await allCommissions(db);
    expect(commission).toMatchObject({
      affiliateId: affiliate.id,
      stripeInvoiceId: "in_1",
      paidAmount: 5_880n,
      baseAmount: 4_900n,
      amount: 980n,
      currency: "USD",
      review: "clear",
    });
    // 30-day hold by default.
    expect(commission?.dueAt.getTime()).toBe(
      (commission?.paidAt.getTime() ?? 0) + 30 * 86_400_000,
    );
    expect(await ledgerOf(db, commission?.id ?? "")).toEqual([
      { kind: "earned", amount: 980n },
    ]);
  });

  it("earns once per invoice, however often Stripe sends it", async () => {
    await referredCustomer();
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "invoice.paid", invoice());
    expect(await allCommissions(db)).toHaveLength(1);
  });

  it("earns on an invoice that arrived before its checkout", async () => {
    const { click } = await seedProgram(db);
    await deliver(db, "invoice.paid", invoice());
    expect(await allCommissions(db)).toHaveLength(0);

    await deliver(
      db,
      "checkout.session.completed",
      subscriptionCheckout(click.id),
    );
    expect(await allCommissions(db)).toHaveLength(1);
  });

  it("earns when a customer's checkout and invoice are processed at the same moment", async () => {
    const { click } = await seedProgram(db, {
      program: { commissionDuration: "lifetime" },
    });
    const customers = Array.from({ length: 10 }, (_, i) => `cus_race_${i}`);
    const pairs = await Promise.all(
      customers.map(async (customer, i) => [
        await storeEvent(db, {
          type: "checkout.session.completed",
          object: {
            ...subscriptionCheckout(click.id),
            customer,
            invoice: `in_race_${i}`,
          },
        }),
        await storeEvent(db, {
          type: "invoice.paid",
          object: invoice({ id: `in_race_${i}`, customer }),
        }),
      ]),
    );
    await Promise.all(
      pairs
        .flat()
        .map((event) => processStripeEvent({ db, logger, hashIp }, event.id)),
    );
    expect(await allCommissions(db)).toHaveLength(customers.length);
  });

  it("earns nothing on a free trial, and starts with the first real payment", async () => {
    await referredCustomer({ program: { commissionDuration: "once" } });
    await deliver(
      db,
      "invoice.paid",
      invoice({
        id: "in_trial",
        amount_paid: 0,
        total: 0,
        total_excluding_tax: 0,
      }),
    );
    await deliver(db, "invoice.paid", renewal("in_first", 1));
    const earned = await allCommissions(db);
    expect(earned.map((c) => c.stripeInvoiceId)).toEqual(["in_first"]);
  });

  it("follows upgrades: a bigger invoice earns more", async () => {
    await referredCustomer({ program: { commissionDuration: "lifetime" } });
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "invoice.paid", {
      ...renewal("in_2", 1),
      amount_paid: 11_760,
      total: 11_760,
      total_excluding_tax: 9_800,
    });
    expect((await allCommissions(db)).map((c) => c.amount)).toEqual([
      980n,
      1_960n,
    ]);
  });

  it("pays monthly for the program's months, then stops", async () => {
    await referredCustomer({
      program: { commissionDuration: "months", commissionMonths: 3 },
    });
    for (const month of [0, 1, 2, 3, 4]) {
      await deliver(db, "invoice.paid", renewal(`in_${month}`, month));
    }
    expect((await allCommissions(db)).map((c) => c.stripeInvoiceId)).toEqual([
      "in_0",
      "in_1",
      "in_2",
    ]);
  });

  it("pays a flat amount per payment", async () => {
    await referredCustomer({
      program: {
        commissionType: "flat",
        commissionBasisPoints: null,
        commissionAmount: 2_500n,
        commissionCurrency: "USD",
      },
    });
    await deliver(db, "invoice.paid", invoice());
    expect((await allCommissions(db))[0]?.amount).toBe(2_500n);
  });

  it("earns on one-off Checkout payments without an invoice", async () => {
    const { click } = await seedProgram(db);
    await deliver(db, "checkout.session.completed", {
      ...subscriptionCheckout(click.id),
      mode: "payment",
      invoice: null,
      customer: null,
      payment_intent: "pi_9",
      amount_total: 10_000,
    });
    expect(await allCommissions(db)).toEqual([
      expect.objectContaining({
        stripePaymentIntentId: "pi_9",
        amount: 2_000n,
      }),
    ]);
  });

  it("earns nothing for suspended affiliates", async () => {
    await referredCustomer();
    const { affiliates } = await import("@dop/db");
    await db
      .update(affiliates)
      .set({ status: "suspended" })
      .where(eq(affiliates.status, "approved"));
    await deliver(db, "invoice.paid", invoice());
    expect(await allCommissions(db)).toHaveLength(0);
  });
});

describe("the self-referral check", () => {
  it("holds a commission when the customer is the affiliate", async () => {
    const { userId } = await referredCustomer();
    const [affiliateUser] = await db
      .select()
      .from(user)
      .where(eq(user.id, userId));
    await deliver(
      db,
      "invoice.paid",
      invoice({ customer_email: affiliateUser?.email.toUpperCase() }),
    );
    expect((await allCommissions(db))[0]).toMatchObject({
      review: "held",
      reviewReason: "The customer's email is the affiliate's own.",
    });
  });

  it("holds a commission when the click came from the affiliate's own connection", async () => {
    const { userId } = await referredCustomer({
      clickIpHash: hashIp("198.51.100.7"),
    });
    await db.insert(session).values({
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      userId,
      ipAddress: "198.51.100.7",
      expiresAt: new Date(Date.now() + 86_400_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await deliver(db, "invoice.paid", invoice());
    expect((await allCommissions(db))[0]?.review).toBe("held");
  });

  it("holds a commission whose click came from a paid ad", async () => {
    await referredCustomer({
      clickLandingUrl: "https://acme.example/?via=ada&gclid=Cj0KCQ",
    });
    await deliver(db, "invoice.paid", invoice());
    expect((await allCommissions(db))[0]).toMatchObject({
      review: "held",
      reviewReason:
        "The referral click came from Google Ads. Check the affiliate isn't bidding on your brand name.",
    });
  });

  it("pays a paid-ad sale when the program allows paid ads", async () => {
    await referredCustomer({
      clickLandingUrl: "https://acme.example/?via=ada&gclid=Cj0KCQ",
      program: { paidAdReferrals: "allow" },
    });
    await deliver(db, "invoice.paid", invoice());
    expect((await allCommissions(db))[0]?.review).toBe("clear");
  });

  it("clears ordinary customers", async () => {
    await referredCustomer({ clickIpHash: hashIp("203.0.113.1") });
    await deliver(db, "invoice.paid", invoice());
    expect((await allCommissions(db))[0]?.review).toBe("clear");
  });
});
