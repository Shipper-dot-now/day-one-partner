import {
  affiliateCommissionRules,
  commissionColumns,
  commissions,
  createDb,
  customerMigrationPayments,
  importedCustomers,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { activateCustomer } from "@dop/migrations/customer-activation";
import { customerRecord, listCustomers } from "@dop/migrations/customer-status";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { hashIp } from "../test/commission-harness.ts";
import { prepareCustomer } from "../test/customer-migration.ts";
import { invoice } from "../test/stripe-objects.ts";
import { processCustomerActivation } from "./customer-activation.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

it.each([
  ["lifetime", "once"],
  ["lifetime", "months"],
  ["once", "lifetime"],
] as const)(
  "reviews a %s program under the affiliate's %s rule before activation",
  async (program, custom) => {
    const { customer, affiliate, workspaceId, userId } = await prepareCustomer(
      db,
      program,
    );
    await db.insert(affiliateCommissionRules).values({
      workspaceId,
      affiliateId: affiliate.id,
      ...commissionColumns({
        reward: { type: "percentage", basisPoints: 2500 },
        duration:
          custom === "months" ? { type: custom, months: 12 } : { type: custom },
      }),
    });
    const review = await listCustomers(db, workspaceId);
    const individual = await customerRecord(db, workspaceId, customer.id);
    const issue =
      "The program needs verified commission history for its reward duration.";
    expect.soft(individual.duration).toBe(custom);
    expect
      .soft(review.customers[0]?.issues)
      .toEqual(custom === "lifetime" ? [] : [issue]);
    const activate = () =>
      activateCustomer(
        { db, boss: createJobQueue(db) },
        {
          workspaceId,
          userId,
          customerId: customer.id,
          revision: 0,
        },
      );
    if (custom !== "lifetime") {
      await expect(activate()).rejects.toThrow(issue);
      expect(await db.select().from(referrals)).toEqual([]);
    } else {
      await activate();
      expect(await db.select().from(referrals)).toMatchObject([
        { importedHistoryKnown: false, importedActivationReady: false },
      ]);
    }
  },
);

async function queueCustomer(ctx: Awaited<ReturnType<typeof prepareCustomer>>) {
  const stripe = fakeStripe(({ path }) => ({
    status: 200,
    body: stripeList(
      path === "/v1/invoices" ? [invoice({ livemode: false })] : [],
    ),
  }))("rk_test_duration");
  const deps = {
    db,
    boss: createJobQueue(db),
    hashIp,
    logger: createLogger("test", "silent"),
    stripeFor: () => Promise.resolve(stripe),
  };
  const input = {
    workspaceId: ctx.workspaceId,
    customerId: ctx.customer.id,
    userId: ctx.userId,
    revision: 0,
  };
  await activateCustomer(deps, input);
  await activateCustomer(deps, input);
  return async (until: "earn" | "complete") => {
    for (let n = 0; n < 20; n++) {
      const [row] = await db.select().from(importedCustomers);
      if (!row) throw new Error("Missing customer");
      if (row.catchupPhase === until) return row;
      const step = { customerId: row.id, step: row.catchupStep };
      for (let replay = 0; replay < 2; replay++)
        await processCustomerActivation(
          deps,
          step,
          new AbortController().signal,
        );
    }
    throw new Error("Catchup did not reach expected phase");
  };
}

it("keeps a staged invoice pending if a twelve month override now needs history", async () => {
  const ctx = await prepareCustomer(db);
  const run = await queueCustomer(ctx);
  await run("earn");
  await db.insert(affiliateCommissionRules).values({
    workspaceId: ctx.workspaceId,
    affiliateId: ctx.affiliate.id,
    ...commissionColumns({
      reward: { type: "percentage", basisPoints: 2500 },
      duration: { type: "months", months: 12 },
    }),
  });
  await expect(run("complete")).rejects.toThrow("verified commission history");
  expect(await db.select().from(customerMigrationPayments)).toMatchObject([
    { externalId: "in_1", processedAt: null },
  ]);
  expect(await db.select().from(commissions)).toEqual([]);
  expect(await db.select().from(referrals)).toMatchObject([
    { importedActivationReady: false },
  ]);
  await db
    .update(importedCustomers)
    .set({ historyKnown: true, commissionedPayments: 0 })
    .where(eq(importedCustomers.id, ctx.customer.id));
  // The actual referral used to earn must have the verified history too.
  await expect(run("complete")).rejects.toThrow("verified commission history");
  expect(await db.select().from(customerMigrationPayments)).toMatchObject([
    { processedAt: null },
  ]);
  await db
    .update(referrals)
    .set({ importedHistoryKnown: true })
    .where(eq(referrals.affiliateId, ctx.affiliate.id));
  expect((await run("complete")).activationStatus).toBe("active");
  expect(await db.select().from(commissions)).toMatchObject([
    { amount: 1225n, livemode: false },
  ]);
});

it("processes an invoice once under a lifetime override on a limited program", async () => {
  const ctx = await prepareCustomer(db, "months");
  await db.insert(affiliateCommissionRules).values({
    workspaceId: ctx.workspaceId,
    affiliateId: ctx.affiliate.id,
    ...commissionColumns({
      reward: { type: "percentage", basisPoints: 2500 },
      duration: { type: "lifetime" },
    }),
  });
  const run = await queueCustomer(ctx);
  expect((await run("complete")).activationStatus).toBe("active");
  expect(await db.select().from(commissions)).toMatchObject([
    { amount: 1225n, review: "clear" },
  ]);
  expect(await db.select().from(customerMigrationPayments)).toMatchObject([
    { processedAt: expect.any(Date) },
  ]);
});

it("pauses a staged invoice when a lifetime override is removed and resumes if restored", async () => {
  const ctx = await prepareCustomer(db, "once");
  const restore = () =>
    db.insert(affiliateCommissionRules).values({
      workspaceId: ctx.workspaceId,
      affiliateId: ctx.affiliate.id,
      ...commissionColumns({
        reward: { type: "percentage", basisPoints: 1750 },
        duration: { type: "lifetime" },
      }),
    });
  await restore();
  const run = await queueCustomer(ctx);
  await run("earn");
  await db
    .delete(affiliateCommissionRules)
    .where(eq(affiliateCommissionRules.affiliateId, ctx.affiliate.id));
  await expect(run("complete")).rejects.toThrow("verified commission history");
  expect(await db.select().from(customerMigrationPayments)).toMatchObject([
    { processedAt: null },
  ]);
  expect(await db.select().from(commissions)).toEqual([]);
  await restore();
  expect((await run("complete")).activationStatus).toBe("active");
  expect(await db.select().from(commissions)).toMatchObject([{ amount: 858n }]);
});
