import { commissions, createDb, importedCustomers, programs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { activateCustomer } from "@dop/migrations/customer-activation";
import { createBoss, declareQueues, type PgBoss } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, inject, it } from "vitest";
import { hashIp } from "../test/commission-harness.ts";
import { prepareCustomer } from "../test/customer-migration.ts";
import { sale } from "../test/initial-rate-fixtures.ts";
import { renewal } from "../test/stripe-objects.ts";
import { processCustomerActivation } from "./customer-activation.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
let boss: PgBoss;
beforeAll(async () => {
  boss = createBoss(url, "producer");
  await boss.start();
  await declareQueues(boss);
});
beforeEach(() => resetDatabase(url));
afterAll(async () => {
  await boss.stop({ graceful: false, close: true });
  await close();
});

// Two renewals after the 2026-01-01 cutover, each paid by its own card charge.
const first = { ...renewal("in_first", 1), livemode: false };
const second = { ...renewal("in_second", 2), livemode: false };
function stripe(calls: string[]) {
  const client = fakeStripe(({ path, query }) => {
    calls.push(path);
    if (path === "/v1/invoices")
      return { status: 200, body: stripeList([first, second]) };
    if (path === "/v1/charges")
      return {
        status: 200,
        body: stripeList([
          sale("ch_first", first.created),
          sale("ch_second", second.created),
        ]),
      };
    if (path === "/v1/invoice_payments") {
      const charge =
        query.get("invoice") === "in_first" ? "ch_first" : "ch_second";
      return {
        status: 200,
        body: stripeList([
          {
            id: `ip_${charge}`,
            invoice: query.get("invoice"),
            status: "paid",
            payment: { type: "payment_intent", payment_intent: `pi_${charge}` },
          },
        ]),
      };
    }
    return { status: 200, body: stripeList([]) };
  })("rk_test_catchup");
  return {
    db,
    boss,
    logger: createLogger("test", "silent"),
    hashIp,
    stripeFor: () => Promise.resolve(client),
  };
}
async function activate(initialRate: boolean) {
  const ctx = await prepareCustomer(db);
  if (initialRate)
    await db
      .update(programs)
      .set({
        commissionInitialBasisPoints: 5_000,
        commissionInitialPayments: 1,
      })
      .where(eq(programs.id, ctx.program.id));
  const calls: string[] = [];
  const worker = stripe(calls);
  await activateCustomer(worker, {
    workspaceId: ctx.workspaceId,
    customerId: ctx.customer.id,
    userId: ctx.userId,
    revision: 0,
  });
  for (let attempt = 0; attempt < 40; attempt++) {
    const [row] = await db
      .select()
      .from(importedCustomers)
      .where(eq(importedCustomers.id, ctx.customer.id));
    if (row?.activationStatus !== "queued") break;
    await processCustomerActivation(
      worker,
      { customerId: ctx.customer.id, step: row.catchupStep },
      new AbortController().signal,
    );
  }
  const [row] = await db
    .select()
    .from(importedCustomers)
    .where(eq(importedCustomers.id, ctx.customer.id));
  const earned = await db
    .select()
    .from(commissions)
    .orderBy(commissions.paidAt);
  return { row, earned, calls };
}

it("catches up a stepped program at the initial rate, then the recurring rate", async () => {
  const { row, earned, calls } = await activate(true);
  expect(row?.activationStatus).toBe("active");
  expect(earned.map((c) => [c.stripeInvoiceId, c.amount])).toEqual([
    ["in_first", 2_450n],
    ["in_second", 980n],
  ]);
  expect(calls).toContain("/v1/charges");
});

it("makes no sale-history calls for a flat-rate program", async () => {
  const { row, earned, calls } = await activate(false);
  expect(row?.activationStatus).toBe("active");
  expect(earned.map((c) => c.amount)).toEqual([980n, 980n]);
  expect(calls).not.toContain("/v1/charges");
});
