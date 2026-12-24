import { createIpHasher } from "@dop/core";
import {
  commissions,
  createDb,
  importedCustomers,
  programs,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { listCustomers } from "@dop/migrations/customer-status";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { deliver } from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { invoice } from "../test/stripe-objects.ts";

// Someone signed up through an affiliate's link at the old platform but
// never paid, and was imported. After the switch they become a Stripe
// customer under the same email: the affiliate the old platform had earns.

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
const hashIp = createIpHasher("test-secret");
const DAY_MS = 86_400_000;
const NOW = Math.floor(Date.now() / 1000);

beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** The program, and an imported sign-up under `email` who never paid. */
async function importedSignup(
  email: string,
  options: {
    status?: "approved" | "suspended";
    expiresInDays?: number;
    uid?: string;
  } = {},
) {
  const seeded = await seedProgram(
    db,
    options.status ? { status: options.status } : {},
  );
  const expiresAt =
    options.expiresInDays === undefined
      ? null
      : new Date(Date.now() + options.expiresInDays * DAY_MS).toISOString();
  const [customer] = await db
    .insert(importedCustomers)
    .values({
      workspaceId: seeded.workspaceId,
      source: "firstpromoter",
      sourceAccount: "fp-account",
      externalId: `referral-${email}`,
      programId: seeded.program.id,
      livemode: false,
      cutoverAt: new Date(Date.now() - DAY_MS),
      fingerprint: `fingerprint-${email}`,
      affiliateId: seeded.affiliate.id,
      awaitingFirstPayment: true,
      profile: {
        recordType: "source_customer",
        original: {},
        id: `referral-${email}`,
        email,
        uid: options.uid ?? null,
        name: null,
        promoterId: null,
        promoterEmail: null,
        refToken: null,
        campaign: null,
        state: "signup",
        referredAt: "2026-01-01T00:00:00Z",
        customerSince: null,
        cancelledAt: null,
        expiresAt,
        stripeCustomerId: null,
        stripeAccountId: null,
        requiresReview: false,
      },
    })
    .returning();
  if (!customer) throw new Error("Expected imported customer");
  return { ...seeded, customer };
}

async function customerCreated(email: string, description?: string) {
  const event = await storeEvent(db, {
    type: "customer.created",
    object: { id: "cus_1", email, description, metadata: {}, created: NOW },
  });
  await processStripeEvent({ db, logger, hashIp }, event.id);
}

describe("crediting an imported sign-up who becomes a customer", () => {
  it("credits the old platform's affiliate and links the imported customer", async () => {
    const { affiliate, customer } = await importedSignup("Grace@Example.com");
    await customerCreated("grace@example.com");
    const [referral] = await db.select().from(referrals);
    expect(referral).toMatchObject({
      affiliateId: affiliate.id,
      stripeCustomerId: "cus_1",
      source: "import",
    });
    const [linked] = await db.select().from(importedCustomers);
    expect(linked).toMatchObject({
      id: customer.id,
      referralId: referral?.id,
      stripeCustomerId: "cus_1",
      activationStatus: "active",
    });
  });

  it("finds them by the ID Chargebee labels the customer with, whatever the billing email", async () => {
    // FirstPromoter's UID is Chargebee's customer ID; Chargebee writes it
    // into the Stripe customers it creates, often under a billing address.
    const { affiliate } = await importedSignup("maria@chatbots.example", {
      uid: "100042",
    });
    await customerCreated(
      "billing@chatbots.example",
      "Chargebee handle: 100042",
    );
    const [referral] = await db.select().from(referrals);
    expect(referral).toMatchObject({
      affiliateId: affiliate.id,
      stripeCustomerId: "cus_1",
      source: "import",
    });
  });

  it("credits nobody for another email", async () => {
    await importedSignup("grace@example.com");
    await customerCreated("ada@example.com");
    expect(await db.select().from(referrals)).toEqual([]);
  });

  it("credits nobody once the old platform's referral has expired", async () => {
    await importedSignup("grace@example.com", { expiresInDays: -1 });
    await customerCreated("grace@example.com");
    expect(await db.select().from(referrals)).toEqual([]);
  });

  it("credits nobody through an affiliate who isn't approved", async () => {
    await importedSignup("grace@example.com", { status: "suspended" });
    await customerCreated("grace@example.com");
    expect(await db.select().from(referrals)).toEqual([]);
  });
});

it.each(["once", "months", "lifetime"] as const)(
  "keeps the original %s limit when a cancelled subscriber returns",
  async (duration) => {
    const email = "return@example.test";
    const { customer, program } = await importedSignup(email);
    const firstPaidAt = new Date((NOW - 180 * 86400) * 1000);
    const cutoverAt = new Date((NOW - 30) * 1000);
    await db
      .update(programs)
      .set({
        commissionDuration: duration,
        commissionMonths: duration === "months" ? 3 : null,
        commissionBasisPoints: 3000,
      })
      .where(eq(programs.id, program.id));
    await db
      .update(importedCustomers)
      .set({
        source: "rewardful",
        cutoverAt,
        awaitingFirstPayment: false,
        noLongerPaying: true,
        profile: {
          ...customer.profile,
          state: "conversion",
          customerSince: firstPaidAt.toISOString(),
          cancelledAt: cutoverAt.toISOString(),
        },
        historyKnown: true,
        commissionedPayments: 1,
        firstPaidAt,
      })
      .where(eq(importedCustomers.id, customer.id));
    await customerCreated(email);
    const pay = (id: string, at: number) =>
      deliver(
        db,
        "invoice.paid",
        invoice({
          id,
          customer_email: email,
          created: at,
          status_transitions: { paid_at: at },
        }),
      );
    await pay("in_new", NOW + 1);
    await pay("in_old", NOW - 30);
    await pay("in_new", NOW + 1);
    expect((await db.select().from(commissions)).map((c) => c.amount)).toEqual(
      duration === "lifetime" ? [1470n] : [],
    );
    expect(await db.select().from(referrals)).toMatchObject([
      {
        importedCutoverAt: cutoverAt,
        importedFirstPaidAt: firstPaidAt,
        importedCommissioned: 1,
        importedHistoryKnown: true,
        referredAt: null,
      },
    ]);
  },
);

it("leaves a returning customer with an unknown payment count for review", async () => {
  const email = "unknown@example.test";
  const { customer } = await importedSignup(email);
  await db
    .update(importedCustomers)
    .set({
      awaitingFirstPayment: false,
      noLongerPaying: true,
      profile: { ...customer.profile, state: "cancelled" },
    })
    .where(eq(importedCustomers.id, customer.id));
  await customerCreated(email);
  expect(await db.select().from(referrals)).toEqual([]);
  expect(await db.select().from(importedCustomers)).toMatchObject([
    { activationStatus: "inactive" },
  ]);
  const review = await listCustomers(db, customer.workspaceId);
  expect(review.customers[0]?.issues).toContain(
    "The program needs verified commission history for its reward duration.",
  );
  expect(review.counts.cancelled).toBe(0);
});

it.each([true, false])(
  "preserves a used reward when the invoice arrives first with email %s",
  async (hasEmail) => {
    const email = "late@example.test";
    const { customer } = await importedSignup(email);
    await db
      .update(importedCustomers)
      .set({
        source: "rewardful",
        awaitingFirstPayment: false,
        noLongerPaying: true,
        historyKnown: true,
        commissionedPayments: 1,
        firstPaidAt: new Date((NOW - 864000) * 1000),
        profile: { ...customer.profile, state: "cancelled" },
      })
      .where(eq(importedCustomers.id, customer.id));
    const paid = invoice({
      customer_email: hasEmail ? email : null,
      created: NOW,
      status_transitions: { paid_at: NOW },
      amount_paid: 14400,
      total: 14400,
      total_excluding_tax: 12000,
    });
    await deliver(db, "invoice.paid", paid);
    await customerCreated(email);
    await deliver(db, "invoice.paid", paid);
    expect(await db.select().from(referrals)).toMatchObject([
      { importedCommissioned: 1, importedCutoverAt: customer.cutoverAt },
    ]);
    expect(await db.select().from(commissions)).toEqual([]);
  },
);
