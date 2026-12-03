import { money } from "@dop/core";
import {
  billingCharges,
  createDb,
  freeWorkspaces,
  workspaceBilling,
  workspaceStanding,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { BillingConfig } from "@dop/stripe";
import { type FakeRequest, fakeStripe } from "@dop/stripe/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { saleCommission } from "../test/billing.ts";
import { seedProgram } from "../test/fixtures.ts";
import { chargeSavedCard } from "./card.ts";
import { chargeUsageFees } from "./charges.ts";
import { collectMonthlyFees } from "./fees.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const fixedFee: BillingConfig = {
  priceId: "price_zero",
  plan: {
    model: "monthly_fee",
    freeUpTo: money(500_000n, "USD"),
    fee: money(4_900n, "USD"),
  },
  basis: "affiliate_revenue",
};
const percentage: BillingConfig = {
  priceId: "price_zero",
  plan: {
    model: "percentage",
    freeUpTo: money(500_000n, "USD"),
    basisPoints: 100,
  },
  basis: "affiliate_revenue",
};
const oct = (day: number) => new Date(Date.UTC(2026, 9, day, 12));
const nov = (day: number) => new Date(Date.UTC(2026, 10, day, 4));

/** Our Stripe account, which must never be asked for anything. */
function ourStripe() {
  const requests: FakeRequest[] = [];
  const stripe = fakeStripe((request) => {
    requests.push(request);
    return { status: 500, body: { error: { type: "api_error" } } };
  })("sk_test_ours");
  return { stripe, requests };
}

/** A free subscriber $2,000 over October's limit. */
async function freeSubscriber() {
  const seeded = await seedProgram(db);
  await db.insert(workspaceBilling).values({
    workspaceId: seeded.workspaceId,
    livemode: false,
    stripeCustomerId: "cus_ours",
    stripeSubscriptionId: "sub_1",
    subscriptionStatus: "active",
  });
  await saleCommission(db, seeded, { base: 700_000n, paidAt: oct(10) });
  await db.insert(freeWorkspaces).values({ workspaceId: seeded.workspaceId });
  return seeded;
}

describe("a free workspace", () => {
  it("is never sent a monthly fee", async () => {
    const { workspaceId } = await freeSubscriber();
    const { stripe, requests } = ourStripe();
    const deps = {
      db,
      livemode: false,
      billing: fixedFee,
      billingStripe: stripe,
    };
    await collectMonthlyFees(deps, { now: oct(12) });
    await collectMonthlyFees(deps, { now: oct(12), workspaceId });
    expect(await db.select().from(billingCharges)).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("is never charged a fee it owed before it was made free", async () => {
    const { workspaceId } = await freeSubscriber();
    await db.insert(billingCharges).values({
      workspaceId,
      livemode: false,
      month: "2026-09",
      usage: 700_000n,
      amount: 4_900n,
      standalone: true,
      createdAt: oct(1),
    });
    await db.insert(billingCharges).values({
      workspaceId,
      livemode: false,
      month: "2026-08",
      usage: 700_000n,
      amount: 4_900n,
      standalone: true,
      stripeInvoiceId: "in_1",
      payUrl: "https://invoice.stripe.test/in_1",
      declinedAt: oct(1),
    });
    const { stripe, requests } = ourStripe();
    const deps = {
      db,
      livemode: false,
      billing: fixedFee,
      billingStripe: stripe,
    };
    await collectMonthlyFees(deps, { now: oct(12), workspaceId });
    expect(await chargeSavedCard(deps, { workspaceId, now: oct(12) })).toEqual({
      paid: 0,
    });
    expect(requests).toEqual([]);
    expect(
      await workspaceStanding(db, {
        workspaceId,
        livemode: false,
        now: oct(30),
        defaults: fixedFee,
      }),
    ).toBeNull();
  });

  it("is never added a percentage fee", async () => {
    await freeSubscriber();
    const { stripe, requests } = ourStripe();
    expect(
      await chargeUsageFees(
        { db, livemode: false, billing: percentage, billingStripe: stripe },
        nov(4),
      ),
    ).toEqual({ charged: 0, failed: 0 });
    expect(await db.select().from(billingCharges)).toEqual([]);
    expect(requests).toEqual([]);
  });
});
