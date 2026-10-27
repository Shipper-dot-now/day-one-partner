import {
  affiliates,
  importedCustomers,
  member,
  migrationRecords,
  referrals,
  stripeConnections,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { CustomerStatus } from "@dop/migrations/customer-contracts";
import { normalizeSourceCustomer } from "@dop/migrations/source-customers";
import { fakeStripe } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { backgroundContext } from "../test/background-migrations.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
let mode = false;
let deleted = false;
beforeAll(async () => {
  t = await createTestApp({
    stripeClient: fakeStripe(({ path }) => ({
      status: 200,
      body: {
        id: path.split("/").at(-1),
        object: "customer",
        livemode: mode,
        deleted,
      },
    })),
  });
});
beforeEach(async () => {
  await resetDatabase(t.databaseUrl);
  mode = false;
  deleted = false;
});
afterAll(() => t.close());
async function fixture() {
  const ctx = await backgroundContext(t);
  const [owner] = await t.deps.db.select().from(user);
  if (!owner) throw new Error("Missing owner");
  const [affiliate] = await t.deps.db
    .insert(affiliates)
    .values({
      workspaceId: ctx.workspaceId,
      programId: ctx.configuration.programId,
      userId: owner.id,
      status: "approved",
    })
    .returning();
  const profile = normalizeSourceCustomer({
    source: "rewardful",
    mapping: {},
    index: 0,
    row: {
      id: "ref1",
      customer: { id: "cus_original" },
      affiliate: { id: "a1" },
      state: "active",
      created_at: "2025-01-01T00:00:00Z",
    },
  });
  const [customer] = await t.deps.db
    .insert(importedCustomers)
    .values({
      workspaceId: ctx.workspaceId,
      source: "rewardful",
      sourceAccount: "primary",
      externalId: "ref1",
      programId: ctx.configuration.programId,
      livemode: false,
      cutoverAt: new Date(ctx.configuration.cutoverAt),
      profile,
      fingerprint: "source",
    })
    .returning();
  if (!customer || !affiliate) throw new Error("Missing customer");
  await t.deps.stripe.connections.saveKey({
    workspaceId: ctx.workspaceId,
    userId: owner.id,
    stripeAccountId: "acct_test",
    livemode: false,
    apiKey: "rk_test_review",
    eventsCursor: null,
  });
  const body = {
    revision: 0,
    affiliateId: affiliate.id,
    stripeCustomerId: "cus_original",
    billingEvidence: "Application UID crosswalk checked by owner",
    history: { knowledge: "unknown" },
    termsConfirmed: true,
  };
  return { ...ctx, customer, body, owner };
}
it("verifies Stripe account/mode, preserves unknown history and rejects stale reviews", async () => {
  const ctx = await fixture();
  const path = `${ctx.base}/customers/${ctx.customer.id}/review`;
  mode = true;
  expect(
    (await t.app.request(path, asUser(ctx.cookie, "POST", ctx.body))).status,
  ).toBe(409);
  mode = false;
  deleted = true;
  expect(
    (await t.app.request(path, asUser(ctx.cookie, "POST", ctx.body))).status,
  ).toBe(409);
  deleted = false;
  const response = await t.app.request(
    path,
    asUser(ctx.cookie, "POST", ctx.body),
  );
  expect(response.status).toBe(200);
  expect(CustomerStatus.parse(await response.json())).toMatchObject({
    historyKnown: false,
    commissionedPayments: null,
    stripeCustomerId: "cus_original",
    revision: 1,
  });
  expect(
    (await t.app.request(path, asUser(ctx.cookie, "POST", ctx.body))).status,
  ).toBe(409);
  await t.deps.db
    .update(member)
    .set({ role: "member" })
    .where(eq(member.userId, ctx.owner.id));
  expect(
    (
      await t.app.request(
        path,
        asUser(ctx.cookie, "POST", { ...ctx.body, revision: 1 }),
      )
    ).status,
  ).toBe(403);
});
it("requires coherent commission evidence and rejects source account mismatches", async () => {
  const ctx = await fixture();
  const path = `${ctx.base}/customers/${ctx.customer.id}/review`;
  expect(
    (
      await t.app.request(
        path,
        asUser(ctx.cookie, "POST", {
          ...ctx.body,
          history: {
            knowledge: "known",
            commissionedPayments: 1,
            firstPaidAt: null,
            evidence: "source report",
          },
        }),
      )
    ).status,
  ).toBe(400);
  const future = await t.app.request(
    path,
    asUser(ctx.cookie, "POST", {
      ...ctx.body,
      history: {
        knowledge: "known",
        commissionedPayments: 1,
        firstPaidAt: "2026-02-01T00:00:00Z",
        evidence: "source report",
      },
    }),
  );
  expect(future.status).toBe(409);
  await t.deps.db
    .update(importedCustomers)
    .set({
      profile: { ...ctx.customer.profile, stripeAccountId: "acct_other" },
    })
    .where(eq(importedCustomers.id, ctx.customer.id));
  expect(
    (await t.app.request(path, asUser(ctx.cookie, "POST", ctx.body))).status,
  ).toBe(409);
  const [row] = await t.deps.db.select().from(importedCustomers);
  expect(row?.revision).toBe(0);
  expect(row?.stripeCustomerId).toBeNull();
  expect(
    (await t.deps.db.select().from(stripeConnections))[0]?.stripeAccountId,
  ).toBe("acct_test");
});

it("audits later history reviews while preserving activated attribution", async () => {
  const ctx = await fixture();
  const path = `${ctx.base}/customers/${ctx.customer.id}/review`;
  const first = await t.app.request(path, asUser(ctx.cookie, "POST", ctx.body));
  expect(first.status).toBe(200);
  const [referral] = await t.deps.db
    .insert(referrals)
    .values({
      workspaceId: ctx.workspaceId,
      programId: ctx.configuration.programId,
      affiliateId: ctx.body.affiliateId,
      livemode: false,
      stripeCustomerId: "cus_original",
      source: "import",
      importedHistoryKnown: false,
    })
    .returning();
  if (!referral) throw new Error("Missing referral");
  await t.deps.db
    .update(importedCustomers)
    .set({ referralId: referral.id, activationStatus: "active" })
    .where(eq(importedCustomers.id, ctx.customer.id));
  const body = {
    ...ctx.body,
    revision: 1,
    history: {
      knowledge: "known",
      commissionedPayments: 2,
      firstPaidAt: "2025-02-01T00:00:00Z",
      evidence: "Verified two distinct source payment IDs",
    },
  };
  const updated = await t.app.request(path, asUser(ctx.cookie, "POST", body));
  expect(updated.status).toBe(200);
  expect(CustomerStatus.parse(await updated.json())).toMatchObject({
    historyKnown: true,
    commissionedPayments: 2,
    revision: 2,
  });
  expect((await t.deps.db.select().from(referrals))[0]).toMatchObject({
    importedHistoryKnown: true,
    importedCommissioned: 2,
  });
  expect(
    await t.deps.db
      .select()
      .from(migrationRecords)
      .where(eq(migrationRecords.kind, "customer_review")),
  ).toHaveLength(2);
  expect(
    (
      await t.app.request(
        path,
        asUser(ctx.cookie, "POST", {
          ...body,
          revision: 2,
          stripeCustomerId: "cus_someoneelse",
        }),
      )
    ).status,
  ).toBe(409);
});
