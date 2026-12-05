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

// Some companies bill with Chargebee, which charges through Stripe.
// FirstPromoter knows each customer by Chargebee's ID (its UID), and
// Chargebee writes that ID into the Stripe customers it creates: "Chargebee
// handle: 100042". The billing email there often differs from the one the
// customer signed up with.

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const source = firstpromoterSource({
  referrals: [
    {
      id: 501,
      email: "maria@chatbots.example",
      uid: "100042",
      state: "active",
      created_at: "2026-01-01T00:00:00Z",
      customer_since: "2026-01-02T00:00:00Z",
      promoter_campaign: {
        campaign_id: 4210,
        promoter_id: 1,
        campaign: { id: 4210, name: "Gold Affiliates" },
      },
    },
  ],
});

/** Imports the account, switches, and runs the switch with this Stripe. */
async function switchWith(
  stripeCustomers: { id: string; reference: string | null }[][],
) {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, source);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  const pagesRead: (string | null)[] = [];
  await driveConnector(t, ctx.id, source, {
    stopBeforeFinish: true,
    listStripeCustomers: (_connectionId, after) => {
      pagesRead.push(after);
      const page = after === null ? 0 : Number(after.split("-")[1]);
      return Promise.resolve({
        customers: stripeCustomers[page] ?? [],
        next: page + 1 < stripeCustomers.length ? `page-${page + 1}` : null,
      });
    },
    findStripeCustomerByEmail: () =>
      Promise.reject(new Error("Matched by billing ID, not email")),
    verifyStripeCustomer: (_connectionId, id) =>
      Promise.resolve({ id, livemode: false, deleted: false }),
  });
  const [customer] = await t.deps.db.select().from(importedCustomers);
  return { ctx, customer, pagesRead };
}

it("finds the Stripe customer Chargebee labelled with the customer's ID, reading every page", async () => {
  const { customer, pagesRead } = await switchWith([
    [
      { id: "cus_someoneElse", reference: "176001" },
      { id: "cus_plain", reference: null },
    ],
    [{ id: "cus_chatbots", reference: "100042" }],
  ]);
  expect(pagesRead).toEqual([null, "page-1"]);
  expect(customer).toMatchObject({
    billingReferenceMatches: ["cus_chatbots"],
    stripeCustomerId: "cus_chatbots",
  });
  expect(customer?.billingEvidence).toContain(
    "billing tool labelled it with the source's customer ID",
  );
});

it("keeps the customer in review when two Stripe customers carry its ID", async () => {
  const { ctx, customer } = await switchWith([
    [
      { id: "cus_first", reference: "100042" },
      { id: "cus_second", reference: "100042" },
    ],
  ]);
  expect(customer?.stripeCustomerId).toBeNull();
  expect((await status(t, ctx)).issues.map((i) => i.message)).toEqual(
    expect.arrayContaining([
      expect.stringContaining(
        "Several Stripe customers carry this customer's billing ID",
      ),
    ]),
  );
});
