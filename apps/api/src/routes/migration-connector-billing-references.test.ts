import { importedCustomers } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { CustomerList } from "@dop/migrations/customer-contracts";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  driveConnector,
  status,
  stepConnector,
} from "../test/connector-source.ts";
import {
  firstpromoterContext,
  firstpromoterSource,
} from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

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

function referral(fields: Record<string, string>) {
  return firstpromoterSource({
    referrals: [
      {
        id: 501,
        email: "maria@chatbots.example",
        uid: "100042",
        ...fields,
        ...(fields.nested && { customer: { id: fields.nested } }),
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
}

/** Imports the account, switches, and runs the switch with this Stripe. */
async function switchWith(
  stripeCustomers: { id: string; reference: string | null }[][],
  fields: Record<string, string> = {},
  deleted = "",
  legacy: boolean | "verified" | "nested" | "live" = false,
) {
  const source = referral(fields);
  const verified: string[] = [];
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, source);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  if (legacy) {
    for (let n = 0; n < 100; n++) {
      if ((await stepConnector(t, ctx.id, source)).phase === "billing") break;
    }
    await t.deps.db
      .update(importedCustomers)
      .set({
        ...(legacy === "live" && {
          livemode: true,
          billingReferenceMatches: ["cus_Live"],
        }),
        ...(legacy === "verified" && {
          stripeCustomerId: fields.uid,
          stripeAccountId: "acct_connector",
          billingEvidence:
            "Source API customer ID verified against Stripe connection old.",
          termsConfirmed: true,
        }),
        profile:
          legacy === "nested"
            ? sql`jsonb_set(${importedCustomers.profile}, '{stripeCustomerId}', '"cus_Other"'::jsonb)`
            : sql`jsonb_set(${importedCustomers.profile}, '{stripeCustomerId}', ${importedCustomers.profile}->'uid')`,
      })
      .where(eq(importedCustomers.workspaceId, ctx.workspaceId));
  }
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
    verifyStripeCustomer: (_connectionId, id) => {
      verified.push(id);
      return Promise.resolve({ id, livemode: false, deleted: id === deleted });
    },
  });
  const [customer] = await t.deps.db.select().from(importedCustomers);
  return { ctx, customer, pagesRead, verified };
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

it.each(["", "cus_1234"])(
  "resolves a Stripe shaped UID by billing label even with deleted ID %s",
  async (deleted) => {
    const { customer, verified } = await switchWith(
      [
        [{ id: "cus_1234", reference: "other" }],
        [{ id: "cus_Actual", reference: "cus_1234" }],
      ],
      { uid: "cus_1234" },
      deleted,
    );
    expect(verified).toEqual(["cus_Actual"]);
    expect(customer).toMatchObject({
      profile: { uid: "cus_1234", stripeCustomerId: null },
      stripeCustomerId: "cus_Actual",
      activationStatus: "queued",
    });
  },
);

it.each(["cus_1234", "cus_Explicit"])(
  "keeps an explicit Stripe customer ID ahead of a billing label for UID %s",
  async (uid) => {
    const { customer, verified, pagesRead } = await switchWith(
      [[{ id: "cus_Actual", reference: "cus_1234" }]],
      { uid, stripe_customer_id: "cus_Explicit" },
    );
    expect(pagesRead).toEqual([]);
    expect(verified).toEqual(["cus_Explicit"]);
    expect(customer?.stripeCustomerId).toBe("cus_Explicit");
  },
);

it("checks billing labels when resuming a profile that copied its UID into the Stripe field", async () => {
  const { customer, verified } = await switchWith(
    [[{ id: "cus_Actual", reference: "cus_1234" }]],
    { uid: "cus_1234" },
    "",
    true,
  );
  expect(verified).toEqual(["cus_Actual"]);
  expect(customer?.stripeCustomerId).toBe("cus_Actual");
});

it("rechecks an unlinked UID after an interruption between verification and activation", async () => {
  const { customer, verified } = await switchWith(
    [[{ id: "cus_Actual", reference: "cus_1234" }]],
    { uid: "cus_1234" },
    "",
    "verified",
  );
  expect(verified).toEqual(["cus_Actual"]);
  expect(customer).toMatchObject({
    stripeCustomerId: "cus_Actual",
    activationStatus: "queued",
  });
});

it.each([true, "verified"] as const)(
  "keeps a copied UID out of the review form when a later page makes the label ambiguous, legacy %s",
  async (legacy) => {
    const { ctx, verified } = await switchWith(
      [
        [{ id: "cus_Actual", reference: "cus_1234" }],
        [{ id: "cus_Second", reference: "cus_1234" }],
      ],
      { uid: "cus_1234" },
      "",
      legacy,
    );
    expect(verified).toEqual([]);
    const list = await parsed(
      t.app.request(`${ctx.base}/customers`, asUser(ctx.cookie, "GET")),
      CustomerList,
    );
    expect(list.counts.unverifiedBilling).toBe(1);
    expect(list.customers).toMatchObject([
      {
        stripeCustomerId: null,
        profile: { uid: "cus_1234", stripeCustomerId: null },
        activationStatus: "inactive",
      },
    ]);
  },
);

it("rescans labels for a saved FirstPromoter customer.id different from its UID", async () => {
  const { verified } = await switchWith(
    [[{ id: "cus_Actual", reference: "100042" }]],
    { nested: "cus_Other" },
    "",
    "nested",
  );
  expect(verified).toEqual(["cus_Actual"]);
});

it("never verifies a live profile with the test connector when the source ID is reused", async () => {
  const { customer, verified } = await switchWith(
    [],
    { uid: "cus_1234" },
    "",
    "live",
  );
  expect(verified).toEqual([]);
  expect(customer).toMatchObject({
    livemode: true,
    stripeCustomerId: null,
    activationStatus: "inactive",
    billingReferenceMatches: ["cus_Live"],
  });
});
