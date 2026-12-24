import { type BillingMonth, money } from "@dop/core";
import { billingCharges, createDb, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { fakeStripe } from "@dop/stripe/testing";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { hashIp } from "../test/commission-harness.ts";
import { ACCOUNT, seedProgram } from "../test/fixtures.ts";
import {
  polarOrder,
  SELLER,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import { subscriptionCheckout } from "../test/stripe-objects.ts";
import { collectMonthlyFees } from "./fees.ts";
import { resumeHeldEvents } from "./resume.ts";
import { totalRevenue } from "./total-revenue.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const now = new Date("2026-11-02T12:00:00Z");
const paidAt = now.getTime() / 1000;
const paused = async () => false;
const process = (id: string) =>
  processStripeEvent(
    { db, hashIp, logger: createLogger("worker", "silent"), paused },
    id,
  );
const billingStripe = fakeStripe(() => {
  throw new Error("Unexpected billing request");
})("sk_test_fee");
const billing = {
  basis: "total_revenue",
  priceId: "price_zero",
  plan: {
    model: "monthly_fee",
    freeUpTo: money(15000n, "USD"),
    fee: money(4900n, "USD"),
  },
} as const;

const stripePayment = {
  provider: "stripe",
  providerAccountId: ACCOUNT,
  providerEventId: "evt_card",
  livemode: false,
  receivedAt: now,
  heldAt: now,
  type: "checkout.session.async_payment_succeeded",
  payload: {
    created: paidAt,
    data: {
      object: {
        ...subscriptionCheckout("ada"),
        customer: "cus_real",
        mode: "payment",
        invoice: null,
        created: paidAt,
        payment_intent: "pi_paid",
      },
    },
  },
} as const;

async function seedAdjustment(type: string, amount: number, status: string) {
  const { workspaceId } = await seedProviderProgram(db, "polar");
  const base = {
    workspaceId,
    provider: "polar",
    providerAccountId: SELLER,
    livemode: false,
    receivedAt: now,
  } as const;
  const timestamp = now.toISOString();
  await db.insert(providerEvents).values([
    {
      ...base,
      type: "order.paid",
      providerEventId: "order",
      processedAt: now,
      payload: { timestamp, data: polarOrder({ created_at: timestamp }) },
    },
    stripePayment,
    {
      ...base,
      type,
      providerEventId: "adjustment",
      heldAt: now,
      payload: {
        timestamp,
        data: {
          id: "adjust",
          order_id: "order-1",
          amount,
          tax_amount: 0,
          currency: "usd",
          status,
        },
      },
    },
  ]);
  return workspaceId;
}

it.each([
  { type: "refund.updated", amount: 2400, status: "succeeded", retry: false },
  { type: "refund.updated", amount: 600, status: "succeeded", retry: true },
  { type: "dispute.synced", amount: 5100, status: "lost", retry: true },
])(
  "waits for the held $amount Polar adjustment before claiming a Stripe month's fee",
  async ({ type, amount, status, retry }) => {
    const workspaceId = await seedAdjustment(type, amount, status);
    let refuse = retry;
    const collectFees = (id: string, from: BillingMonth) =>
      collectMonthlyFees(
        { db, billingStripe, billing, livemode: false },
        { now, workspaceId: id, from },
      );
    const run = () =>
      resumeHeldEvents(
        {
          db,
          paused,
          collectFees,
          process: (id) => {
            if (refuse && id === adjustment?.id)
              return Promise.reject(new Error("temporarily unavailable"));
            return process(id);
          },
        },
        { now, workspaceId },
      );
    const adjustment = (await db.select().from(providerEvents)).find(
      (row) => row.type === type,
    );
    expect(adjustment).toBeDefined();
    await run();
    if (retry) {
      expect(
        (await collectFees(workspaceId, "2026-11")).failed,
      ).toBeGreaterThan(0);
      expect(await db.select().from(billingCharges)).toEqual([]);
      refuse = false;
      await run();
    }
    await collectFees(workspaceId, "2026-11");
    const claims = await db.select().from(billingCharges);
    if (amount === 600) {
      expect(claims).toMatchObject([
        { month: "2026-11", usage: 16080n, amount: 4900n },
      ]);
    } else expect(claims).toEqual([]);
    expect(
      (
        await totalRevenue(db, {
          workspaceId,
          livemode: false,
          month: "2026-11",
        })
      ).get("USD"),
    ).toBe(16680n - BigInt(amount));
    expect(await run()).toEqual({ resumed: 0 });
  },
);

it("checks delayed Checkout in the payment month across a month end", async () => {
  const { workspaceId } = await seedProgram(db);
  const object = {
    ...stripePayment.payload.data.object,
    created: Date.parse("2026-10-31") / 1000,
  };
  await db.insert(providerEvents).values({
    ...stripePayment,
    payload: { created: paidAt, data: { object } },
  });
  const months: string[] = [];
  await resumeHeldEvents(
    {
      db,
      paused,
      process,
      collectFees: (_, from) => {
        months.push(from);
        return Promise.resolve(undefined);
      },
    },
    { now, workspaceId },
  );
  expect(months).toEqual(["2026-11"]);
  expect(
    (
      await totalRevenue(db, { workspaceId, livemode: false, month: "2026-11" })
    ).get("USD"),
  ).toBe(5880n);
  expect(
    (
      await totalRevenue(db, { workspaceId, livemode: false, month: "2026-10" })
    ).get("USD") ?? 0n,
  ).toBe(0n);
});
