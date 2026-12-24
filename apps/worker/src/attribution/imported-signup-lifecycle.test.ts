import { commissions, createDb, importedCustomers, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { listCustomers } from "@dop/migrations/customer-status";
import { normalizeSourceCustomer } from "@dop/migrations/source-customers";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { deliver } from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
import { invoice } from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const email = "buyer@example.test";
const now = Math.floor(Date.now() / 1000);

async function signup(fields: Record<string, string | boolean>) {
  const { workspaceId, program, affiliate } = await seedProgram(db, {
    program: { commissionBasisPoints: 3000, commissionDuration: "lifetime" },
  });
  const profile = normalizeSourceCustomer({
    source: "firstpromoter",
    index: 0,
    mapping: {},
    row: {
      id: "ref1",
      email,
      uid: "100042",
      state: "signup",
      created_at: "2025-01-01T00:00:00Z",
      ...fields,
    },
  });
  await db.insert(importedCustomers).values({
    workspaceId,
    programId: program.id,
    affiliateId: affiliate.id,
    source: "firstpromoter",
    sourceAccount: "primary",
    externalId: profile.id,
    profile,
    fingerprint: "test",
    livemode: false,
    cutoverAt: new Date((now - 60) * 1000),
    awaitingFirstPayment: true,
  });
  return { workspaceId, profile };
}

async function purchase(invoiceFirst: boolean) {
  const pay = () =>
    deliver(
      db,
      "invoice.paid",
      invoice({
        customer_email: email,
        created: now + 1,
        status_transitions: { paid_at: now + 1 },
      }),
    );
  if (invoiceFirst) await pay();
  await deliver(db, "customer.created", {
    id: "cus_1",
    email,
    metadata: {},
    created: now,
    ...(invoiceFirst && { description: "Chargebee handle: 100042" }),
  });
  await pay();
}

it.each([false, true])(
  "never awards an explicitly expired signup without an expiry date, invoice first %s",
  async (invoiceFirst) => {
    const { profile } = await signup({ is_expired: true });
    expect(profile).toMatchObject({
      requiresReview: true,
      expiresAt: null,
      original: { is_expired: true },
    });
    await purchase(invoiceFirst);
    expect(await db.select().from(referrals)).toEqual([]);
    expect(await db.select().from(commissions)).toEqual([]);
    expect(await db.select().from(importedCustomers)).toMatchObject([
      { activationStatus: "inactive" },
    ]);
  },
);

it.each([
  { is_expired: true },
  { is_expired: "TRUE" },
  { split_details: "split" },
  { cancelled_at: "2025-01-02T00:00:00Z" },
  { created_at: "" },
])(
  "keeps an unresolved signup in review through a late match, %j",
  async (fields) => {
    const { workspaceId } = await signup(fields);
    await purchase(true);
    expect(await db.select().from(referrals)).toEqual([]);
    expect(await db.select().from(commissions)).toEqual([]);
    const review = await listCustomers(db, workspaceId);
    expect(review.counts.awaitingPayment).toBe(0);
    expect(review.customers[0]?.issues.join(" ")).toMatch(
      /lifecycle|referral date/,
    );
  },
);

it("credits a signup explicitly marked unexpired exactly once", async () => {
  await signup({ is_expired: false });
  await purchase(true);
  expect(await db.select().from(commissions)).toMatchObject([
    { amount: 1470n },
  ]);
});

it.each([
  { fields: { is_expired: "1" }, invoiceFirst: false, amount: 2875 },
  { fields: { expires_at: "2025-06-30" }, invoiceFirst: true, amount: 9101 },
])(
  "rejects unresolved expiry evidence $fields across an email change and a $amount invoice",
  async ({ fields, invoiceFirst, amount }) => {
    const { workspaceId } = await signup(fields);
    const pay = () =>
      deliver(
        db,
        "invoice.paid",
        invoice({
          customer_email: email,
          amount_paid: amount,
          total: amount,
          total_excluding_tax: amount,
          created: now + 1,
          status_transitions: { paid_at: now + 1 },
        }),
      );
    if (invoiceFirst) await pay();
    await deliver(db, "customer.created", {
      id: "cus_1",
      email: "billing@example.test",
      metadata: {},
      created: now,
      description: "Chargebee handle: 100042",
    });
    await deliver(db, "customer.updated", {
      id: "cus_1",
      email,
      metadata: {},
      created: now,
    });
    await pay();
    expect(await db.select().from(commissions)).toEqual([]);
    expect(await db.select().from(referrals)).toEqual([]);
    const result = await listCustomers(db, workspaceId);
    expect(result.customers[0]?.issues.join(" ")).toContain("lifecycle");
    expect(result.counts.awaitingPayment).toBe(0);
  },
);

it.each([
  { billingReferenceMatches: ["cus_left", "cus_right"] },
  {
    stripeCustomerId: "cus_verified",
    billingEvidence: "Verified in billing records",
  },
])(
  "never lets a late email override saved billing evidence %j",
  async (evidence) => {
    const { workspaceId } = await signup({});
    await db
      .update(importedCustomers)
      .set(evidence)
      .where(eq(importedCustomers.workspaceId, workspaceId));
    await purchase(true);
    expect(await db.select().from(referrals)).toEqual([]);
    expect(await db.select().from(commissions)).toEqual([]);
    expect((await listCustomers(db, workspaceId)).counts.awaitingPayment).toBe(
      0,
    );
  },
);
