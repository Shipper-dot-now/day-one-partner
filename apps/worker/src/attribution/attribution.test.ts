import { createIpHasher } from "@dop/core";
import {
  clicks,
  createDb,
  providerEvents,
  referralCodes,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { revokeConnection } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
const hashIp = createIpHasher("test-secret");

beforeEach(() => resetDatabase(url));
afterAll(() => close());

async function process(type: string, object: Record<string, unknown>) {
  const event = await storeEvent(db, { type, object });
  await processStripeEvent({ db, logger, hashIp }, event.id);
  return event;
}

/** A completed subscription checkout, as Stripe sends it. */
const checkout = (overrides: Record<string, unknown>) => ({
  id: "cs_1",
  mode: "subscription",
  payment_status: "paid",
  client_reference_id: null,
  customer: "cus_1",
  payment_intent: null,
  invoice: "in_1",
  metadata: {},
  currency: "usd",
  amount_total: 4_900,
  created: 1_790_000_000,
  ...overrides,
});

describe("crediting sales to affiliates", () => {
  it("credits a checkout's customer to the click it carried", async () => {
    const { affiliate, click, workspaceId } = await seedProgram(db);
    const event = await process(
      "checkout.session.completed",
      checkout({ client_reference_id: click.id }),
    );
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({
        workspaceId,
        affiliateId: affiliate.id,
        clickId: click.id,
        stripeCustomerId: "cus_1",
        source: "checkout",
        providerEventId: event.id,
      }),
    ]);
  });

  it("credits a guest checkout by its payment", async () => {
    const { click } = await seedProgram(db);
    await process(
      "checkout.session.completed",
      checkout({
        client_reference_id: click.id,
        customer: null,
        payment_intent: "pi_1",
      }),
    );
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({
        stripeCustomerId: null,
        stripePaymentIntentId: "pi_1",
      }),
    ]);
  });

  it.each(["ADA", "A", "-ADA", "_ADA"])(
    "accepts registered fallback code %s when the script couldn't record a click",
    async (code) => {
      const { affiliate, workspaceId } = await seedProgram(db);
      if (code !== "ADA")
        await db.insert(referralCodes).values({
          workspaceId,
          affiliateId: affiliate.id,
          code: code.toLowerCase(),
        });
      await process(
        "checkout.session.completed",
        checkout({ client_reference_id: code }),
      );
      expect(await db.select().from(referrals)).toEqual([
        expect.objectContaining({ affiliateId: affiliate.id, clickId: null }),
      ]);
    },
  );

  it("credits customers the company tagged with metadata", async () => {
    const { click } = await seedProgram(db);
    await process("customer.created", {
      id: "cus_9",
      metadata: { dop_referral: click.id },
    });
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({
        stripeCustomerId: "cus_9",
        source: "customer_metadata",
      }),
    ]);
  });

  it("credits subscriptions the company tagged with metadata", async () => {
    const { click } = await seedProgram(db);
    await process("customer.subscription.created", {
      id: "sub_1",
      customer: "cus_5",
      metadata: { dop_referral: click.id },
    });
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({
        stripeCustomerId: "cus_5",
        source: "subscription_metadata",
      }),
    ]);
  });

  it("never moves a customer to a later referral", async () => {
    const { affiliate, click } = await seedProgram(db);
    await process(
      "checkout.session.completed",
      checkout({ client_reference_id: click.id }),
    );
    await process("customer.updated", {
      id: "cus_1",
      metadata: { dop_referral: "someone-else" },
    });
    const rows = await db.select().from(referrals);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.affiliateId).toBe(affiliate.id);
  });

  it.each([
    ["no referral", { client_reference_id: null }],
    [
      "an unknown click",
      { client_reference_id: "0192f3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b" },
    ],
    ["an unknown code", { client_reference_id: "nobody" }],
  ])("credits nothing for %s", async (_, overrides) => {
    await seedProgram(db);
    await process("checkout.session.completed", checkout(overrides));
    expect(await db.select().from(referrals)).toEqual([]);
  });

  it("credits nothing once the company has disconnected Stripe", async () => {
    const { click, workspaceId } = await seedProgram(db);
    await revokeConnection(db, {
      by: { workspaceId },
      livemode: false,
      reason: "disconnected",
      at: new Date(),
    });
    const event = await process(
      "checkout.session.completed",
      checkout({ client_reference_id: click.id }),
    );
    expect(await db.select().from(referrals)).toEqual([]);
    const [stored] = await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.id, event.id));
    expect(stored).toMatchObject({ workspaceId });
    expect(stored?.processedAt).toBeInstanceOf(Date);
  });

  it("credits nothing to affiliates who aren't approved", async () => {
    const { click } = await seedProgram(db, { status: "pending" });
    await process(
      "checkout.session.completed",
      checkout({ client_reference_id: click.id }),
    );
    expect(await db.select().from(referrals)).toEqual([]);
  });
});

it.each([5, 9])(
  "checks a saved checkout %i days after an offline visit",
  async (days) => {
    const { click } = await seedProgram(db, {
      program: { cookieDays: 7 },
      clickedDaysAgo: 3,
    });
    await db
      .update(clicks)
      .set({ visitedAt: new Date(Date.now() - days * 86400000) })
      .where(eq(clicks.id, click.id));
    await process(
      "checkout.session.completed",
      checkout({
        created: Math.floor(Date.now() / 1000),
        client_reference_id: click.id,
      }),
    );
    const rows = await db.select().from(referrals);
    if (days === 9) expect(rows).toEqual([]);
    else
      expect(rows).toMatchObject([
        { clickId: click.id, referredAt: click.createdAt },
      ]);
  },
);
