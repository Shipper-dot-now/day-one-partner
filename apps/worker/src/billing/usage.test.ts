import { money } from "@dop/core";
import { billingUsage, createDb } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createStripeClient } from "@dop/stripe";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { accountEvent, saleCommission } from "../test/billing.ts";
import { seedProgram } from "../test/fixtures.ts";
import { measureUsage, refreshUsage } from "./usage.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const october = (day: number) => new Date(Date.UTC(2026, 9, day, 12));
const usage = (
  workspaceId: string,
  basis: "affiliate_revenue" | "total_revenue",
) =>
  measureUsage(db, { workspaceId, livemode: false, month: "2026-10", basis });

describe("affiliate revenue", () => {
  it("counts referred sales before tax, less refunds, in the month only", async () => {
    const seeded = await seedProgram(db);
    await saleCommission(db, seeded, { base: 100_000n, paidAt: october(2) });
    // Half its commission refunded: half the sale counts.
    await saleCommission(db, seeded, {
      base: 50_000n,
      paidAt: october(20),
      refunded: 5_000n,
    });
    await saleCommission(db, seeded, {
      base: 70_000n,
      paidAt: october(21),
      review: "rejected",
    });
    await saleCommission(db, seeded, {
      base: 9_000n,
      paidAt: october(5),
      currency: "EUR",
    });
    await saleCommission(db, seeded, {
      base: 999_999n,
      paidAt: new Date(Date.UTC(2026, 10, 1)),
    });
    expect(await usage(seeded.workspaceId, "affiliate_revenue")).toEqual({
      usd: 125_000n,
      other: { EUR: "9000" },
    });
  });

  it("rounds a partly refunded sale down, never up", async () => {
    const seeded = await seedProgram(db);
    // Commission 2,000, 667 of it refunded: 10,001 × 1,333 / 2,000 is
    // 6,665.67, which counts as 6,665.
    await saleCommission(db, seeded, {
      base: 10_001n,
      paidAt: october(2),
      refunded: 667n,
    });
    expect((await usage(seeded.workspaceId, "affiliate_revenue")).usd).toBe(
      6_665n,
    );
  });
});

describe("total revenue", () => {
  it("counts every payment once, before tax, less refunds and lost disputes", async () => {
    const seeded = await seedProgram(db);
    const ws = seeded.workspaceId;
    const paid = {
      id: "in_1",
      status: "paid",
      currency: "usd",
      customer: "cus_any",
      amount_paid: 12_000,
      total: 12_000,
      total_excluding_tax: 10_000,
      status_transitions: { paid_at: Math.floor(october(3).getTime() / 1000) },
      created: Math.floor(october(3).getTime() / 1000),
    };
    await accountEvent(db, {
      workspaceId: ws,
      type: "invoice.paid",
      created: october(3),
      object: paid,
    });
    await accountEvent(db, {
      workspaceId: ws,
      type: "invoice.paid",
      created: october(3),
      object: paid,
    });
    await accountEvent(db, {
      workspaceId: ws,
      type: "checkout.session.completed",
      created: october(4),
      object: {
        mode: "payment",
        payment_status: "paid",
        invoice: null,
        payment_intent: "pi_1",
        customer: null,
        currency: "usd",
        amount_total: 5_000,
        total_details: { amount_tax: 0 },
        created: Math.floor(october(4).getTime() / 1000),
      },
    });
    const refund = (status: string) => ({
      id: "re_1",
      payment_intent: "pi_1",
      amount: 2_000,
      currency: "usd",
      status,
    });
    await accountEvent(db, {
      workspaceId: ws,
      type: "refund.created",
      created: october(6),
      object: refund("succeeded"),
    });
    await accountEvent(db, {
      workspaceId: ws,
      type: "charge.dispute.funds_withdrawn",
      created: october(7),
      object: {
        id: "dp_1",
        payment_intent: "pi_2",
        amount: 1_000,
        currency: "usd",
        status: "needs_response",
      },
    });
    expect(await usage(ws, "total_revenue")).toEqual({
      usd: 12_000n,
      other: {},
    });

    // The refund later failed: it takes nothing back.
    await accountEvent(db, {
      workspaceId: ws,
      type: "refund.failed",
      created: october(8),
      object: refund("failed"),
    });
    expect((await usage(ws, "total_revenue")).usd).toBe(14_000n);
  });
});

describe("refreshUsage", () => {
  it("stores this month's all-revenue usage for each connected workspace", async () => {
    const seeded = await seedProgram(db);
    await saleCommission(db, seeded, { base: 100_000n, paidAt: october(2) });
    const referred = {
      priceId: "price_1",
      plan: { model: "flat" as const, freeUpTo: money(500_000n, "USD") },
      basis: "affiliate_revenue" as const,
    };
    // Referred revenue is added up live when shown: nothing to store.
    expect(
      await refreshUsage(
        {
          db,
          livemode: false,
          billing: referred,
          billingStripe: createStripeClient("sk_test_unused"),
        },
        october(15),
      ),
    ).toEqual({ workspaces: 0 });
    const billing = { ...referred, basis: "total_revenue" as const };
    const deps = {
      db,
      livemode: false,
      billing,
      billingStripe: createStripeClient("sk_test_unused"),
    };
    expect(await refreshUsage(deps, october(15))).toEqual({ workspaces: 1 });
    const [row] = await db.select().from(billingUsage);
    expect(row).toMatchObject({ month: "2026-10", basis: "total_revenue" });
    expect(await refreshUsage({ ...deps, billing: null }, october(15))).toEqual(
      {
        workspaces: 0,
      },
    );
  });
});
