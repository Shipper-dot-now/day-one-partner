import { importedCustomers, ledgerEntries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import {
  confirmAttribution,
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import {
  firstpromoterContext,
  firstpromoterSource,
} from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

// Customers who paid and then cancelled at FirstPromoter: nothing to
// review. One still in Stripe is linked, so their referrer earns if they
// come back; one who isn't is kept, set apart, until they pay again.

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

function cancelled(id: number, uid: string) {
  return {
    id,
    email: `customer-${id}@example.test`,
    uid,
    state: "cancelled",
    created_at: "2026-01-01T00:00:00Z",
    customer_since: "2026-01-02T00:00:00Z",
    promoter_campaign: {
      campaign_id: 4210,
      promoter_id: 1,
      campaign: { id: 4210, name: "Gold Affiliates" },
    },
  };
}

const source = firstpromoterSource({
  referrals: [cancelled(601, "176001"), cancelled(602, "176002")],
});

it("links a cancelled customer still in Stripe, and sets apart one who isn't", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, source);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source, {
    stopBeforeFinish: true,
    listStripeCustomers: () =>
      Promise.resolve({
        customers: [{ id: "cus_still", reference: "176001" }],
        next: null,
      }),
    verifyStripeCustomer: (_connectionId, id) =>
      Promise.resolve({ id, livemode: false, deleted: false }),
  });

  const customers = await t.deps.db
    .select({
      externalId: importedCustomers.externalId,
      stripeCustomerId: importedCustomers.stripeCustomerId,
      noLongerPaying: importedCustomers.noLongerPaying,
    })
    .from(importedCustomers)
    .orderBy(importedCustomers.externalId);
  expect(customers).toEqual([
    { externalId: "601", stripeCustomerId: "cus_still", noLongerPaying: true },
    { externalId: "602", stripeCustomerId: null, noLongerPaying: true },
  ]);
  const result = await status(t, ctx);
  expect(result.counts).toMatchObject({
    pendingReviewCustomers: 0,
    cancelledCustomers: 1,
  });
  expect(result.issues.map((i) => i.message).join(" ")).not.toContain(
    "lifecycle",
  );
});

it("saves Rewardful payment history before a cancelled customer can be matched", async () => {
  const ctx = await connectorContext(t);
  const base = rewardfulSource({
    customer: true,
    paid: true,
    campaignPaymentLimit: 1,
  });
  const read: typeof fetch = async (input) => {
    const body = z
      .looseObject({ data: z.array(z.record(z.string(), z.json())) })
      .parse(await (await base(input)).json());
    if (new URL(String(input)).pathname.endsWith("/referrals")) {
      const [customer] = body.data;
      if (!customer) throw new Error("Missing referral");
      Object.assign(customer, {
        became_conversion_at: "2026-01-01T00:00:00Z",
        deactivated_at: "2026-05-01T00:00:00Z",
      });
    }
    return Response.json(body);
  };
  await driveConnector(t, ctx.id, read);
  await confirmAttribution(t, ctx, read);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, read);
  expect(await t.deps.db.select().from(ledgerEntries)).toMatchObject([
    { amount: 12345n },
  ]);
  expect(await t.deps.db.select().from(importedCustomers)).toMatchObject([
    {
      noLongerPaying: true,
      activationStatus: "inactive",
      stripeCustomerId: null,
      historyKnown: true,
      commissionedPayments: 1,
      firstPaidAt: new Date("2026-01-01T00:00:00Z"),
    },
  ]);
});

it("shows an expired FirstPromoter signup in review even when no Stripe customer exists", async () => {
  const ctx = await firstpromoterContext(t);
  const expired = firstpromoterSource({
    referrals: [
      {
        ...cancelled(603, "176003"),
        state: "signup",
        customer_since: null,
        is_expired: true,
      },
    ],
  });
  await driveConnector(t, ctx.id, expired);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, expired);
  expect(await t.deps.db.select().from(importedCustomers)).toMatchObject([
    {
      awaitingFirstPayment: true,
      activationStatus: "inactive",
      profile: { requiresReview: true, expiresAt: null },
    },
  ]);
  expect(await status(t, ctx)).toMatchObject({
    status: "attention",
    counts: { pendingReviewCustomers: 1, awaitingPaymentCustomers: 0 },
    issues: expect.arrayContaining([
      expect.objectContaining({
        kind: "customer",
        message: expect.stringContaining("lifecycle"),
      }),
    ]),
  });
});
