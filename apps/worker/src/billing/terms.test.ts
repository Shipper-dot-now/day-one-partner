import { money } from "@dop/core";
import {
  billingCharges,
  billingTerms,
  billingUsage,
  createDb,
  workspaceBilling,
} from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import type { BillingConfig } from "@dop/stripe";
import { type FakeRequest, fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { ownersTold, saleCommission } from "../test/billing.ts";
import { seedProgram } from "../test/fixtures.ts";
import { chargeUsageFees } from "./charges.ts";
import { movePrices } from "./prices.ts";
import { recountUsage } from "./usage.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const logger = createLogger("worker", "silent");
/** The env's terms: a flat plan, which adds no usage fee. */
const envFlat: BillingConfig = {
  priceId: "price_flat",
  plan: { model: "flat", freeUpTo: money(500_000n, "USD") },
  basis: "affiliate_revenue",
};
const nov = (day: number) => new Date(Date.UTC(2026, 10, day, 4));

/** A subscriber with $7,000 of referred revenue in October 2026. */
async function subscriber() {
  const seeded = await seedProgram(db);
  await db.insert(workspaceBilling).values({
    workspaceId: seeded.workspaceId,
    livemode: false,
    stripeCustomerId: `cus_${crypto.randomUUID()}`,
    stripeSubscriptionId: `sub_${crypto.randomUUID()}`,
    subscriptionStatus: "active",
    stripePriceId: "price_flat",
  });
  await saleCommission(db, seeded, {
    base: 700_000n,
    paidAt: new Date(Date.UTC(2026, 9, 10)),
  });
  return seeded;
}

/** Terms saved by staff: percentage from `startsMonth`, free up to `free`. */
async function savePercentage(
  createdBy: string,
  input: { startsMonth: string; freeDollars: bigint; priceId?: string },
) {
  await db.insert(billingTerms).values({
    livemode: false,
    startsMonth: input.startsMonth,
    model: "percentage",
    freeUpTo: input.freeDollars * 100n,
    rateBasisPoints: 100,
    basis: "affiliate_revenue",
    priceId: input.priceId ?? "price_zero",
    createdBy,
  });
}

function ourStripe(onPrice = "price_flat") {
  const requests: FakeRequest[] = [];
  const stripe = fakeStripe((request) => {
    requests.push(request);
    if (request.path.startsWith("/v1/subscriptions/")) {
      return {
        status: 200,
        body: {
          id: request.path.split("/").at(-1),
          object: "subscription",
          items: { data: [{ id: "si_1", price: { id: onPrice } }] },
        },
      };
    }
    if (request.method === "GET") return { status: 200, body: stripeList([]) };
    return { status: 200, body: { id: "ii_1", object: "invoiceitem" } };
  })("sk_test_ours");
  const posts = (path: string) =>
    requests.filter((r) => r.method === "POST" && r.path.startsWith(path));
  return { stripe, posts };
}

describe("billing on saved terms", () => {
  it("charges a month on the terms in force then, over the env's", async () => {
    const { userId } = await subscriber();
    await savePercentage(userId, {
      startsMonth: "2026-10",
      freeDollars: 5000n,
    });
    // A later change can't reach back into October.
    await savePercentage(userId, {
      startsMonth: "2026-11",
      freeDollars: 10_000n,
    });
    const { stripe } = ourStripe();
    const deps = {
      db,
      livemode: false,
      billing: envFlat,
      billingStripe: stripe,
    };

    await chargeUsageFees(deps, nov(4));
    await ownersTold(db);
    expect(await chargeUsageFees(deps, nov(4))).toEqual({
      charged: 1,
      failed: 0,
    });
    const [charge] = await db.select().from(billingCharges);
    // 1% of the $2,000 over the free $5,000.
    expect(charge).toMatchObject({ month: "2026-10", amount: 2_000n });
  });

  it("applies a limit raised during the month to that month's fee", async () => {
    const { userId } = await subscriber();
    await savePercentage(userId, {
      startsMonth: "2026-10",
      freeDollars: 5000n,
    });
    await savePercentage(userId, {
      startsMonth: "2026-10",
      freeDollars: 10_000n,
    });
    const { stripe } = ourStripe();
    const deps = {
      db,
      livemode: false,
      billing: envFlat,
      billingStripe: stripe,
    };

    expect(await chargeUsageFees(deps, nov(4))).toEqual({
      charged: 0,
      failed: 0,
    });
    expect(await db.select().from(billingCharges)).toEqual([]);
  });
});

describe("movePrices", () => {
  const october = new Date(Date.UTC(2026, 9, 20));

  it("moves subscribers to this month's price once, charging nothing now", async () => {
    const { userId, workspaceId } = await subscriber();
    await savePercentage(userId, {
      startsMonth: "2026-10",
      freeDollars: 5000n,
    });
    const { stripe, posts } = ourStripe("price_flat");
    const deps = {
      db,
      logger,
      livemode: false,
      billing: envFlat,
      billingStripe: stripe,
    };

    expect(await movePrices(deps, october)).toEqual({ moved: 1, failed: 0 });
    const [update] = posts("/v1/subscriptions/");
    expect(update?.body.get("items[0][price]")).toBe("price_zero");
    expect(update?.body.get("proration_behavior")).toBe("none");
    const [row] = await db
      .select()
      .from(workspaceBilling)
      .where(eq(workspaceBilling.workspaceId, workspaceId));
    expect(row?.stripePriceId).toBe("price_zero");

    expect(await movePrices(deps, october)).toEqual({ moved: 0, failed: 0 });
    expect(posts("/v1/subscriptions/")).toHaveLength(1);
  });

  it("waits for terms that start next month, and skips ended subscriptions", async () => {
    const { userId } = await subscriber();
    const ended = await seedWorkspace(db);
    await db.insert(workspaceBilling).values({
      workspaceId: ended.workspaceId,
      livemode: false,
      stripeCustomerId: "cus_ended",
      stripeSubscriptionId: "sub_ended",
      subscriptionStatus: "canceled",
      stripePriceId: "price_flat",
    });
    await savePercentage(userId, {
      startsMonth: "2026-11",
      freeDollars: 5000n,
    });
    const { stripe, posts } = ourStripe("price_flat");
    const deps = {
      db,
      logger,
      livemode: false,
      billing: envFlat,
      billingStripe: stripe,
    };

    expect(await movePrices(deps, october)).toEqual({ moved: 0, failed: 0 });
    expect(await movePrices(deps, nov(1))).toEqual({ moved: 1, failed: 0 });
    expect(posts("/v1/subscriptions/")).toHaveLength(1);
  });

  it("moves a subscriber before the renewal the new terms start with", async () => {
    const { userId, workspaceId } = await subscriber();
    await db
      .update(workspaceBilling)
      .set({ currentPeriodEnd: new Date(Date.UTC(2026, 10, 1)) })
      .where(eq(workspaceBilling.workspaceId, workspaceId));
    await savePercentage(userId, {
      startsMonth: "2026-11",
      freeDollars: 5000n,
    });
    const { stripe, posts } = ourStripe("price_flat");
    const deps = {
      db,
      logger,
      livemode: false,
      billing: envFlat,
      billingStripe: stripe,
    };

    // Still October, but the next renewal is November's: move now.
    expect(await movePrices(deps, october)).toEqual({ moved: 1, failed: 0 });
    expect(posts("/v1/subscriptions/")).toHaveLength(1);
  });

  it("counts all-revenue usage in the background, and leaves referred revenue to be added up live", async () => {
    const { workspaceId } = await subscriber();
    const deps = {
      db,
      livemode: false,
      billing: envFlat,
      billingStripe: ourStripe().stripe,
    };
    const now = new Date(Date.UTC(2026, 9, 20));
    // Referred revenue (the default): nothing to do in the background.
    expect(await recountUsage(deps, { workspaceId, now })).toEqual({
      months: 0,
    });
    expect(await db.select().from(billingUsage)).toEqual([]);

    const allRevenue = {
      ...deps,
      billing: { ...envFlat, basis: "total_revenue" as const },
    };
    expect(await recountUsage(allRevenue, { workspaceId, now })).toEqual({
      months: 1,
    });
    expect(await db.select().from(billingUsage)).toEqual([
      expect.objectContaining({ workspaceId, month: "2026-10" }),
    ]);
  });
});
