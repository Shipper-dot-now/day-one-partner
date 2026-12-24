import {
  commissions,
  createDb,
  importedCustomers,
  ledgerEntries,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { activateCustomer } from "@dop/migrations/customer-activation";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { deliver, hashIp, netOf } from "../test/commission-harness.ts";
import { prepareCustomer } from "../test/customer-migration.ts";
import {
  dispute,
  invoice,
  invoicePayment,
  refund,
} from "../test/stripe-objects.ts";
import { processCustomerActivation } from "./customer-activation.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

async function activate(
  adjustments: Record<string, object[]>,
  beforeScan?: () => Promise<void>,
) {
  const ctx = await prepareCustomer(db);
  const responses: Record<string, object[]> = {
    "/v1/invoices": [invoice({ livemode: false })],
    "/v1/invoice_payments": [invoicePayment()],
    ...adjustments,
  };
  const stripe = fakeStripe(({ path }) => ({
    status: 200,
    body: stripeList(responses[path] ?? []),
  }))("rk_test_local");
  const deps = {
    db,
    boss: createJobQueue(db),
    hashIp,
    logger: createLogger("test", "silent"),
    stripeFor: () => Promise.resolve(stripe),
  };
  await activateCustomer(deps, {
    workspaceId: ctx.workspaceId,
    userId: ctx.userId,
    customerId: ctx.customer.id,
    revision: 0,
  });
  await beforeScan?.();
  for (let i = 0; i < 40; i++) {
    const [row] = await db.select().from(importedCustomers);
    if (row?.activationStatus !== "queued") break;
    await processCustomerActivation(
      deps,
      { customerId: row.id, step: row.catchupStep },
      new AbortController().signal,
    );
  }
  expect(await db.select().from(importedCustomers)).toMatchObject([
    { activationStatus: "active" },
  ]);
  const [earned] = await db.select().from(commissions);
  if (!earned) throw new Error("Missing award");
  expect(earned.review).toBe("clear");
  return earned;
}

it.each([
  { status: "failed", net: 980n },
  { status: "canceled", net: 490n },
  { status: "succeeded", net: 0n },
])(
  "respects the scanned $status refund over a lone stored pending event",
  async ({ status, net }) => {
    const pending = refund({ status: "pending", created: 1790000010 });
    const refunds = [refund({ status, created: 1790000010 })];
    if (status === "canceled")
      refunds.push(refund({ id: "re_partial", amount: 2940 }));
    const earned = await activate({ "/v1/refunds": refunds }, () =>
      deliver(db, "refund.created", pending),
    );
    expect(await netOf(db, earned.id)).toBe(net);
    await deliver(db, "refund.created", pending);
    expect(await netOf(db, earned.id)).toBe(net);
    const entries = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.stripeObjectId, "re_1"));
    expect(entries).toMatchObject([
      status === "succeeded"
        ? { kind: "refund", amount: -980n }
        : { kind: "refund_reversed", amount: 0n },
    ]);
  },
);

it("ignores a failed partial refund first notified after activation while keeping the other refund", async () => {
  const partial = { id: "re_failed", amount: 1701 };
  const earned = await activate({
    "/v1/refunds": [
      refund({ id: "re_kept", amount: 1176 }),
      refund({ ...partial, status: "failed" }),
    ],
  });
  expect(await netOf(db, earned.id)).toBe(784n);
  await deliver(
    db,
    "refund.created",
    refund({ ...partial, status: "pending" }),
  );
  await deliver(
    db,
    "refund.updated",
    refund({ ...partial, status: "pending" }),
  );
  expect(await netOf(db, earned.id)).toBe(784n);
});

it("keeps a won dispute closed when a stored withdrawal replays beside a partial refund", async () => {
  const withdraw = () =>
    deliver(db, "charge.dispute.funds_withdrawn", dispute());
  const earned = await activate(
    {
      "/v1/disputes": [dispute({ status: "won" })],
      "/v1/refunds": [refund({ amount: 1764 })],
    },
    withdraw,
  );
  expect(await netOf(db, earned.id)).toBe(686n);
  await withdraw();
  expect(await netOf(db, earned.id)).toBe(686n);
});
