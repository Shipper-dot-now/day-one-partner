import { createDb, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { allCommissions, deliver } from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
import {
  invoice,
  renewal,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 10 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const DAY = 86_400;
const FIRST_PAID = invoice().created;

describe("when a customer was referred", () => {
  it("earns nothing on what they paid before the referral", async () => {
    await seedProgram(db);
    // Paying customer for two months without any referral…
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "invoice.paid", renewal("in_2", 1));
    // …then the company tags them with an affiliate's code on day 45.
    // (These fixtures date an event by its object's `created`.)
    await deliver(db, "customer.updated", {
      id: "cus_1",
      created: FIRST_PAID + 45 * DAY,
      metadata: { dop_referral: "ada" },
    });
    expect(await allCommissions(db)).toHaveLength(0);

    await deliver(db, "invoice.paid", renewal("in_3", 2));
    expect((await allCommissions(db)).map((c) => c.stripeInvoiceId)).toEqual([
      "in_3",
    ]);
  });

  it("still earns on the first invoice Stripe sends just before its checkout", async () => {
    const { click } = await seedProgram(db);
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "checkout.session.completed", {
      ...subscriptionCheckout(click.id),
      created: FIRST_PAID + 30 * 60,
    });
    expect(await allCommissions(db)).toHaveLength(1);
  });

  it("credits nobody for a click older than the program's cookie window", async () => {
    const { click } = await seedProgram(db, { program: { cookieDays: 30 } });
    const now = Math.floor(Date.now() / 1000);
    await deliver(db, "checkout.session.completed", {
      ...subscriptionCheckout(click.id),
      created: now + 40 * DAY,
    });
    expect(await db.select().from(referrals)).toEqual([]);

    await deliver(db, "checkout.session.completed", {
      ...subscriptionCheckout(click.id),
      id: "cs_2",
      created: now + 10 * DAY,
    });
    expect(await db.select().from(referrals)).toHaveLength(1);
  });

  it("pays a first-payment-only program on the payment made first, whatever arrived first", async () => {
    const { click } = await seedProgram(db, {
      program: { commissionDuration: "once" },
    });
    await deliver(db, "invoice.paid", renewal("in_2", 1));
    await deliver(db, "invoice.paid", invoice());
    await deliver(
      db,
      "checkout.session.completed",
      subscriptionCheckout(click.id),
    );
    expect((await allCommissions(db)).map((c) => c.stripeInvoiceId)).toEqual([
      "in_1",
    ]);
  });
});
