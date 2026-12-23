import { createIpHasher, signupEmailHash } from "@dop/core";
import { commissions, createDb, referrals, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";

// Someone clicks an affiliate's link on one device, signs up there (the
// tracking script reports the email), then pays from another: the payment
// carries no referral, only the email.

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
const hashIp = createIpHasher("test-secret");
const DAY_MS = 86_400_000;
const NOW = Math.floor(Date.now() / 1000);

beforeEach(() => resetDatabase(url));
afterAll(() => close());

async function process(type: string, object: Record<string, unknown>) {
  const event = await storeEvent(db, { type, object });
  await processStripeEvent({ db, logger, hashIp }, event.id);
}

/** The program, and a sign-up through its click under `email`. */
async function signedUp(
  email: string,
  options: Parameters<typeof seedProgram>[1] & { daysAgo?: number } = {},
) {
  const seeded = await seedProgram(db, options);
  await db.insert(signups).values({
    workspaceId: seeded.workspaceId,
    clickId: seeded.click.id,
    emailHash: signupEmailHash(seeded.workspaceId, email),
    createdAt: new Date(Date.now() - (options.daysAgo ?? 0) * DAY_MS),
  });
  return seeded;
}

/** A completed checkout with no referral on it, as Stripe sends it. */
const checkout = (overrides: Record<string, unknown> = {}) => ({
  id: "cs_1",
  mode: "subscription",
  payment_status: "paid",
  client_reference_id: null,
  customer: "cus_1",
  payment_intent: null,
  invoice: "in_1",
  metadata: {},
  customer_details: { email: "grace@example.com" },
  currency: "usd",
  amount_total: 4_900,
  created: NOW,
  ...overrides,
});

describe("crediting a payment to a sign-up with the same email", () => {
  it("credits a checkout to the click the customer signed up through", async () => {
    const { affiliate, click } = await signedUp("Grace@Example.com");
    await process("checkout.session.completed", checkout());
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({
        affiliateId: affiliate.id,
        clickId: click.id,
        stripeCustomerId: "cus_1",
        source: "signup",
      }),
    ]);
  });

  it("credits a customer the company created at sign-up", async () => {
    const { affiliate } = await signedUp("grace@example.com");
    await process("customer.created", {
      id: "cus_1",
      email: "grace@example.com",
      metadata: {},
      created: NOW,
    });
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({
        affiliateId: affiliate.id,
        stripeCustomerId: "cus_1",
        source: "signup",
      }),
    ]);
  });

  it("prefers the referral the checkout carried", async () => {
    const { click } = await signedUp("grace@example.com");
    await process(
      "checkout.session.completed",
      checkout({ client_reference_id: click.id }),
    );
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({ source: "checkout" }),
    ]);
  });

  it("credits nobody for another email", async () => {
    await signedUp("grace@example.com");
    await process(
      "checkout.session.completed",
      checkout({ customer_details: { email: "ada@example.com" } }),
    );
    expect(await db.select().from(referrals)).toEqual([]);
  });

  it("credits nobody once the sign-up is older than the cookie window", async () => {
    await signedUp("grace@example.com", {
      program: { cookieDays: 30 },
      daysAgo: 32,
    });
    await process("checkout.session.completed", checkout());
    expect(await db.select().from(referrals)).toEqual([]);
  });

  it("credits nobody for a sale made before the click", async () => {
    // Their old payment's event arrives late, after they clicked and signed up.
    await signedUp("grace@example.com");
    const oneOff = {
      mode: "payment",
      invoice: null,
      payment_intent: "pi_1",
      amount_total: 5_880,
    };
    await process(
      "checkout.session.completed",
      checkout({ ...oneOff, created: NOW - 10 * 86_400 }),
    );
    expect(await db.select().from(referrals)).toEqual([]);
    expect(await db.select().from(commissions)).toEqual([]);
  });

  it("credits a sale the clocks put a few minutes before the click", async () => {
    await signedUp("grace@example.com");
    await process(
      "checkout.session.completed",
      checkout({ created: NOW - 10 * 60 }),
    );
    expect(await db.select().from(referrals)).toHaveLength(1);
  });

  it("credits nobody through an affiliate who isn't approved", async () => {
    await signedUp("grace@example.com", { status: "suspended" });
    await process("checkout.session.completed", checkout());
    expect(await db.select().from(referrals)).toEqual([]);
  });
});
