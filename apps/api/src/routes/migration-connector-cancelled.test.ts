import { importedCustomers } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { driveConnector, status } from "../test/connector-source.ts";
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
