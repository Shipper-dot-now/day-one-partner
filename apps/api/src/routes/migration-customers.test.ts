import { importedCustomers, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { CustomerList } from "@dop/migrations/customer-contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  approve,
  backgroundContext,
  runPhase,
  startImport,
  uploadFile,
} from "../test/background-migrations.ts";
import {
  createTestApp,
  createWorkspace,
  type TestApp,
} from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** 581 sign-ups who never paid, 59 paying customers, 28 who cancelled. */
const stateOf = (i: number) => {
  if (i < 581) return "signup";
  return i < 640 ? "active" : "cancelled";
};

it("preserves native FirstPromoter customers, blank emails and campaign issues without inventing financial history", async () => {
  const original = await backgroundContext(t, "firstpromoter");
  const ctx = {
    ...original,
    configuration: {
      ...original.configuration,
      customerImportMode: "profiles" as const,
    },
  };
  const promoters = await uploadFile(t, ctx, {
    kind: "promoters",
    content:
      "id,email,name,status,codes,sourceCampaign\np1,partner@example.test,Partner,approved,partner,Primary",
  });
  const customers = await uploadFile(t, ctx, {
    kind: "customers",
    content: `id,state,email,uid,promoter_email,campaign,created_at,customer_since\n${Array.from({ length: 668 }, (_, i) => `${i},${stateOf(i)},${i < 355 ? `customer${i}@example.test` : ""},${i + 1000},${i < 648 ? "partner@example.test" : "absent@example.test"},${i < 606 ? "Primary" : "Other"},2025-01-01 00:00:00 UTC,${i < 581 ? "" : "2025-02-01 00:00:00 UTC"}`).join("\n")}`,
  });
  const item = await startImport(t, ctx, {
    promoters: promoters.id,
    customers: customers.id,
  });
  const preview = await runPhase(t, ctx, item.id);
  expect(preview.summary.customers).toBe(668);
  await approve(t, ctx, preview);
  expect((await runPhase(t, ctx, item.id)).status).toBe("completed");
  const rows = await t.deps.db.select().from(importedCustomers);
  expect(rows).toHaveLength(668);
  expect(rows.filter((row) => !row.profile.email)).toHaveLength(313);
  expect(rows.filter((row) => row.affiliateId)).toHaveLength(606);
  expect(
    rows.filter((row) => row.attributionIssue?.includes("campaign")),
  ).toHaveLength(42);
  expect(
    rows.filter((row) => row.attributionIssue?.includes("no unique")),
  ).toHaveLength(20);
  expect(
    rows.every(
      (row) =>
        !row.historyKnown &&
        row.commissionedPayments === null &&
        row.stripeCustomerId === null,
    ),
  ).toBe(true);
  expect(await t.deps.db.select().from(referrals)).toHaveLength(0);
  const list = await parsed(
    t.app.request(`${ctx.base}/customers`, asUser(ctx.cookie, "GET")),
    CustomerList,
  );
  expect(list.counts).toEqual({
    total: 668,
    active: 0,
    queued: 0,
    // 62 have no matching referrer; the 28 of them who cancelled are set
    // apart, so 34 need review.
    unresolvedReferrer: 34,
    // The 581 sign-ups never paid, and 28 paid then cancelled: kept, but
    // nothing to review.
    unverifiedBilling: 59,
    awaitingPayment: 581,
    cancelled: 28,
  });
  expect(list.customers).toHaveLength(50);
  expect(list.nextCursor).not.toBeNull();
  const again = await startImport(t, ctx, { customers: customers.id });
  const second = await runPhase(t, ctx, again.id);
  await approve(t, ctx, second);
  expect((await runPhase(t, ctx, again.id)).result?.skipped).toBe(668);
  expect(await t.deps.db.select().from(importedCustomers)).toHaveLength(668);
}, 30_000);

it("uses Rewardful's referred customer identity and source affiliate, preserving unsupported states for review", async () => {
  const original = await backgroundContext(t);
  const ctx = {
    ...original,
    configuration: {
      ...original.configuration,
      customerImportMode: "profiles" as const,
    },
  };
  const customers = await uploadFile(t, ctx, {
    kind: "customers",
    format: "json",
    content: JSON.stringify([
      {
        id: "ref1",
        customer: { id: "cus_customer", email: "customer@example.test" },
        affiliate: {
          id: "aff1",
          stripe_customer_id: "cus_affiliate",
          email: "partner@example.test",
        },
        created_at: "2025-01-01T00:00:00Z",
        conversion_state: "conversion",
        stripe_account_id: "acct_source",
        expires_at: "2025-04-01T00:00:00Z",
      },
    ]),
  });
  const preview = await runPhase(
    t,
    ctx,
    (await startImport(t, ctx, { customers: customers.id })).id,
  );
  await approve(t, ctx, preview);
  await runPhase(t, ctx, preview.id);
  const [row] = await t.deps.db.select().from(importedCustomers);
  expect(row?.profile).toMatchObject({
    stripeCustomerId: "cus_customer",
    promoterId: "aff1",
    requiresReview: false,
  });
  expect(row?.stripeCustomerId).toBeNull();
  const list = await parsed(
    t.app.request(`${ctx.base}/customers`, asUser(ctx.cookie, "GET")),
    CustomerList,
  );
  expect(list.customers[0]?.issues.join(" ")).toContain("lifecycle");
  const elsewhereId = await createWorkspace(
    t.app,
    ctx.cookie,
    "another-workspace",
  );
  const hidden = await t.app.request(
    `/v1/workspaces/${elsewhereId}/migrations/customers/${row?.id}`,
    asUser(ctx.cookie, "GET"),
  );
  expect(hidden.status).toBe(404);
});

it("retains an explicitly mapped billing ID in a profile uploaded for review", async () => {
  const original = await backgroundContext(t, "firstpromoter");
  const ctx = {
    ...original,
    configuration: {
      ...original.configuration,
      customerImportMode: "profiles" as const,
      mapping: { customers: { stripeCustomerId: "billing_id" } },
    },
  };
  const file = await uploadFile(t, ctx, {
    kind: "customers",
    content:
      "id,state,uid,billing_id,created_at\nref1,active,cus_Handle,cus_Buyer,2025-03-04 10:00:00 UTC",
  });
  const item = await startImport(t, ctx, { customers: file.id });
  await approve(t, ctx, await runPhase(t, ctx, item.id));
  expect((await runPhase(t, ctx, item.id)).status).toBe("completed");
  const list = await parsed(
    t.app.request(`${ctx.base}/customers`, asUser(ctx.cookie, "GET")),
    CustomerList,
  );
  expect(list.customers).toMatchObject([
    {
      stripeCustomerId: null,
      profile: { uid: "cus_Handle", stripeCustomerId: "cus_Buyer" },
    },
  ]);
});
