import { createIpHasher } from "@dop/core";
import { createDb, importedCustomers, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";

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
