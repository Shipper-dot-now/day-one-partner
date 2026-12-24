import { money } from "@dop/core";
import {
  billingCharges,
  createDb,
  providerEvents,
  workspaceBilling,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import type { BillingConfig } from "@dop/stripe";
import { type FakeRequest, fakeStripe, stripeList } from "@dop/stripe/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { billingEvent, ownersTold, saleCommission } from "../test/billing.ts";
import { ACCOUNT, seedProgram } from "../test/fixtures.ts";
import { chargeUsageFees } from "./charges.ts";
import { processBillingEvent } from "./events.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const logger = createLogger("worker", "silent");
const percentage: BillingConfig = {
  priceId: "price_1",
  plan: {
    model: "percentage",
    freeUpTo: money(500_000n, "USD"),
    basisPoints: 100,
  },
  basis: "affiliate_revenue",
};

/** A fake of our own Stripe account, recording what it was asked. */
function ourStripe(existing: unknown[] = []) {
  const requests: FakeRequest[] = [];
  const stripe = fakeStripe((request) => {
    requests.push(request);
    if (request.method === "GET")
      return { status: 200, body: stripeList(existing) };
    return { status: 200, body: { id: "ii_1", object: "invoiceitem" } };
  })("sk_test_ours");
  const posts = () => requests.filter((r) => r.method === "POST").length;
  return { stripe, posts };
}

async function subscriber(status = "active") {
  const seeded = await seedProgram(db);
  await db.insert(workspaceBilling).values({
    workspaceId: seeded.workspaceId,
    livemode: false,
    stripeCustomerId: `cus_${crypto.randomUUID()}`,
    stripeSubscriptionId: "sub_1",
    subscriptionStatus: status,
  });
  // $7,000 of referred revenue in October: $2,000 over the free $5,000.
  await saleCommission(db, seeded, {
    base: 700_000n,
    paidAt: new Date(Date.UTC(2026, 9, 10)),
  });
  return seeded;
}

const nov = (day: number) => new Date(Date.UTC(2026, 10, day, 4));

describe("chargeUsageFees", () => {
  it("adds last month's fee once the month is final, and only once", async () => {
    await subscriber();
    const { stripe, posts } = ourStripe();
    const deps = {
      db,
      livemode: false,
      billing: percentage,
      billingStripe: stripe,
    };

    expect(await chargeUsageFees(deps, nov(2))).toEqual({
      charged: 0,
      failed: 0,
    });
    // Recorded, but nobody has been emailed about it yet.
    expect((await chargeUsageFees(deps, nov(4))).charged).toBe(0);
    expect(posts()).toBe(0);
    await ownersTold(db);
    expect(await chargeUsageFees(deps, nov(4))).toEqual({
      charged: 1,
      failed: 0,
    });
    const [charge] = await db.select().from(billingCharges);
    expect(charge).toMatchObject({
      month: "2026-10",
      usage: 700_000n,
      amount: 2_000n,
      stripeInvoiceItemId: "ii_1",
    });
    expect(await chargeUsageFees(deps, nov(5))).toEqual({
      charged: 0,
      failed: 0,
    });
    expect(posts()).toBe(1);
  });

  it("finishes a charge claimed before a crash without adding a second", async () => {
    const seeded = await subscriber();
    await db.insert(billingCharges).values({
      workspaceId: seeded.workspaceId,
      livemode: false,
      month: "2026-10",
      usage: 700_000n,
      amount: 2_000n,
    });
    await ownersTold(db);
    const { stripe, posts } = ourStripe([
      { id: "ii_earlier", metadata: { kind: "usage_fee", month: "2026-10" } },
    ]);
    await chargeUsageFees(
      { db, livemode: false, billing: percentage, billingStripe: stripe },
      nov(4),
    );
    const [charge] = await db.select().from(billingCharges);
    expect(charge?.stripeInvoiceItemId).toBe("ii_earlier");
    expect(posts()).toBe(0);
  });

  it("leaves monthly fees to collectMonthlyFees, charged as the month goes over", async () => {
    await subscriber();
    const { stripe, posts } = ourStripe();
    const fixedFee: BillingConfig = {
      ...percentage,
      plan: {
        model: "monthly_fee",
        freeUpTo: money(500_000n, "USD"),
        fee: money(4_900n, "USD"),
      },
    };
    expect(
      await chargeUsageFees(
        { db, livemode: false, billing: fixedFee, billingStripe: stripe },
        nov(4),
      ),
    ).toEqual({ charged: 0, failed: 0 });
    expect(posts()).toBe(0);
  });

  it("charges nothing on flat plans or cancelled subscriptions", async () => {
    await subscriber("canceled");
    const { stripe, posts } = ourStripe();
    const deps = {
      db,
      livemode: false,
      billing: percentage,
      billingStripe: stripe,
    };
    expect(await chargeUsageFees(deps, nov(4))).toEqual({
      charged: 0,
      failed: 0,
    });
    const flat: BillingConfig = {
      ...percentage,
      plan: { model: "flat", freeUpTo: money(500_000n, "USD") },
    };
    expect(await chargeUsageFees({ ...deps, billing: flat }, nov(4))).toEqual({
      charged: 0,
      failed: 0,
    });
    expect(posts()).toBe(0);
  });
});

describe("billing events", () => {
  async function customer() {
    const seeded = await seedProgram(db);
    await db.insert(workspaceBilling).values({
      workspaceId: seeded.workspaceId,
      livemode: false,
      stripeCustomerId: "cus_ours",
    });
    return seeded;
  }
  const subscription = (status: string) => ({
    id: "sub_1",
    customer: "cus_ours",
    status,
    items: { data: [{ current_period_end: 1_795_000_000 }] },
  });
  const state = async () => (await db.select().from(workspaceBilling))[0];

  it("links a completed Checkout and follows the subscription", async () => {
    const seeded = await customer();
    const checkout = await billingEvent(db, {
      type: "checkout.session.completed",
      created: nov(1),
      object: {
        mode: "subscription",
        customer: "cus_ours",
        subscription: "sub_1",
        client_reference_id: seeded.workspaceId,
      },
    });
    expect(await processBillingEvent({ db, logger }, checkout.id)).toBe(
      "processed",
    );
    expect(await processBillingEvent({ db, logger }, checkout.id)).toBe(
      "already_processed",
    );
    expect((await state())?.stripeSubscriptionId).toBe("sub_1");

    const active = await billingEvent(db, {
      type: "customer.subscription.updated",
      created: nov(2),
      object: subscription("active"),
    });
    await processBillingEvent({ db, logger }, active.id);
    expect(await state()).toMatchObject({
      subscriptionStatus: "active",
      currentPeriodEnd: new Date(1_795_000_000 * 1000),
    });
  });

  it("never lets an older event undo a newer one", async () => {
    await customer();
    const newer = await billingEvent(db, {
      type: "customer.subscription.updated",
      created: nov(3),
      object: subscription("active"),
    });
    const older = await billingEvent(db, {
      type: "customer.subscription.updated",
      created: nov(1),
      object: subscription("incomplete"),
    });
    await processBillingEvent({ db, logger }, newer.id);
    await processBillingEvent({ db, logger }, older.id);
    expect((await state())?.subscriptionStatus).toBe("active");
  });
});

it.each([false, true])(
  "defers a new percentage claim only for a matching held refund (live %s)",
  async (livemode) => {
    await subscriber();
    await db.insert(providerEvents).values({
      provider: "stripe",
      providerAccountId: ACCOUNT,
      livemode,
      type: "refund.created",
      providerEventId: "evt_adjust",
      heldAt: nov(1),
      payload: {
        created: Date.parse("2026-10-25") / 1000,
        data: {
          object: {
            id: "re_1",
            payment_intent: "pi_1",
            amount: 300000,
            currency: "usd",
          },
        },
      },
    });
    const { stripe, posts } = ourStripe();
    const result = await chargeUsageFees(
      { db, livemode: false, billing: percentage, billingStripe: stripe },
      nov(4),
    );
    expect(await db.select().from(billingCharges)).toHaveLength(
      livemode ? 1 : 0,
    );
    expect(result.failed).toBe(livemode ? 0 : 1);
    expect(posts()).toBe(0);
  },
);
