import {
  commissions,
  createDb,
  customerMigrationPayments,
  importedCustomers,
  ledgerBalances,
  member,
  programs,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { activateCustomer } from "@dop/migrations/customer-activation";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it, vi } from "vitest";
import { deliver, hashIp, netOf } from "../test/commission-harness.ts";
import { prepareCustomer } from "../test/customer-migration.ts";
import { storeEvent } from "../test/fixtures.ts";
import { invoice, invoicePayment, refund } from "../test/stripe-objects.ts";
import { processCustomerActivation } from "./customer-activation.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
const boss = createJobQueue(db);
beforeEach(() => resetDatabase(url));
afterAll(() => close());
function prepared(duration: "once" | "months" | "lifetime" = "lifetime") {
  return prepareCustomer(db, duration);
}
function deps(data: Partial<Record<string, object[]>> = {}) {
  const stripe = fakeStripe(({ path }) => ({
    status: 200,
    body: stripeList(data[path] ?? []),
  }))("rk_test_customer");
  return {
    db,
    boss,
    logger: createLogger("test", "silent"),
    hashIp,
    stripeFor: () => Promise.resolve(stripe),
  };
}
async function run(customerId: string, worker: ReturnType<typeof deps>) {
  for (let attempts = 0; attempts < 40; attempts++) {
    const [row] = await db
      .select()
      .from(importedCustomers)
      .where(eq(importedCustomers.id, customerId));
    if (row?.activationStatus !== "queued") return row;
    await processCustomerActivation(
      worker,
      { customerId, step: row.catchupStep },
      new AbortController().signal,
    );
  }
  throw new Error("Activation did not finish");
}
it("catches up Stripe invoices and one-off payments once, holds money until refunds finish, then handles renewals", async () => {
  const ctx = await prepared();
  const worker = deps({
    "/v1/invoices": [invoice({ livemode: false })],
    "/v1/invoice_payments": [invoicePayment()],
    "/v1/checkout/sessions": [
      {
        id: "cs_oneoff",
        livemode: false,
        mode: "payment",
        payment_status: "paid",
        customer: "cus_1",
        payment_intent: "pi_oneoff",
        invoice: null,
        currency: "usd",
        amount_total: 1000,
        total_details: { amount_tax: 0 },
        created: 1790000100,
      },
    ],
    "/v1/refunds": [refund()],
  });
  await activateCustomer(worker, {
    workspaceId: ctx.workspaceId,
    customerId: ctx.customer.id,
    userId: ctx.userId,
    revision: 0,
  });
  for (let i = 0; i < 10; i++) {
    const [row] = await db
      .select()
      .from(importedCustomers)
      .where(eq(importedCustomers.id, ctx.customer.id));
    if (row?.catchupPhase === "refunds") break;
    await processCustomerActivation(
      worker,
      { customerId: ctx.customer.id, step: row?.catchupStep ?? 0 },
      new AbortController().signal,
    );
  }
  expect(
    (await db.select().from(commissions)).every(
      (row) => row.reviewReason === "migration_catchup",
    ),
  ).toBe(true);
  expect(
    (
      await ledgerBalances(db, {
        workspaceId: ctx.workspaceId,
        livemode: false,
        now: new Date(),
      })
    )[0]?.due,
  ).toBe(0n);
  expect((await run(ctx.customer.id, worker))?.activationStatus).toBe("active");
  const earned = await db.select().from(commissions);
  expect(earned).toHaveLength(2);
  expect(
    await netOf(
      db,
      earned.find((row) => row.stripeInvoiceId === "in_1")?.id ?? "",
    ),
  ).toBe(0n);
  expect(earned.every((row) => row.review === "clear")).toBe(true);
  await processCustomerActivation(
    worker,
    { customerId: ctx.customer.id, step: 1 },
    new AbortController().signal,
  );
  expect(await db.select().from(commissions)).toHaveLength(2);
  await deliver(db, "invoice.paid", invoice({ id: "in_renewal" }));
  expect(await db.select().from(commissions)).toHaveLength(3);
  await db
    .update(programs)
    .set({ commissionDuration: "once" })
    .where(eq(programs.id, ctx.program.id));
  await deliver(db, "invoice.paid", invoice({ id: "in_rule_changed" }));
  expect(await db.select().from(commissions)).toHaveLength(3);
});
it.each(["once", "months"] as const)(
  "blocks unknown history for %s and rejects a stale activation review",
  async (duration) => {
    const ctx = await prepared(duration);
    await expect(
      activateCustomer(
        { db, boss },
        {
          workspaceId: ctx.workspaceId,
          customerId: ctx.customer.id,
          userId: ctx.userId,
          revision: 0,
        },
      ),
    ).rejects.toThrow("verified commission history");
    expect(await db.select().from(referrals)).toHaveLength(0);
    await expect(
      activateCustomer(
        { db, boss },
        {
          workspaceId: ctx.workspaceId,
          customerId: ctx.customer.id,
          userId: ctx.userId,
          revision: 1,
        },
      ),
    ).rejects.toThrow("changed");
  },
);
it("replays a stored payment received during activation, preserves cutover, and stops when admin access is revoked", async () => {
  const ctx = await prepared();
  const worker = deps();
  await activateCustomer(worker, {
    workspaceId: ctx.workspaceId,
    customerId: ctx.customer.id,
    userId: ctx.userId,
    revision: 0,
  });
  await storeEvent(db, {
    type: "invoice.paid",
    object: invoice({
      id: "in_before",
      status_transitions: {
        paid_at: Date.parse("2026-01-01T00:00:00Z") / 1000,
      },
    }),
  });
  await deliver(db, "invoice.paid", invoice({ id: "in_during" }));
  expect(await db.select().from(commissions)).toHaveLength(0);
  await db
    .update(member)
    .set({ role: "member" })
    .where(eq(member.userId, ctx.userId));
  await expect(run(ctx.customer.id, worker)).rejects.toThrow("owner or admin");
  await db
    .update(member)
    .set({ role: "owner" })
    .where(eq(member.userId, ctx.userId));
  expect((await run(ctx.customer.id, worker))?.activationStatus).toBe("active");
  expect(
    (await db.select().from(commissions)).map((row) => row.stripeInvoiceId),
  ).toEqual(["in_during"]);
});

it("paginates Stripe, stages earlier stored payments before once-only earning, and rolls back a failed next job", async () => {
  const ctx = await prepared("once");
  await db
    .update(importedCustomers)
    .set({ historyKnown: true, commissionedPayments: 0 })
    .where(eq(importedCustomers.id, ctx.customer.id));
  const stripe = fakeStripe(({ path, query }) => {
    if (path !== "/v1/invoices") return { status: 200, body: stripeList([]) };
    const later = !query.get("starting_after");
    const at = later ? 1790000200 : 1790000100;
    return {
      status: 200,
      body: stripeList(
        [
          invoice({
            id: later ? "in_later" : "in_earlier",
            livemode: false,
            created: at,
            status_transitions: { paid_at: at },
          }),
        ],
        later,
      ),
    };
  })("rk_test_pages");
  const worker = { ...deps(), stripeFor: () => Promise.resolve(stripe) };
  await activateCustomer(worker, {
    workspaceId: ctx.workspaceId,
    customerId: ctx.customer.id,
    userId: ctx.userId,
    revision: 0,
  });
  const send = vi
    .spyOn(boss, "send")
    .mockRejectedValueOnce(new Error("queue unavailable"));
  await expect(
    processCustomerActivation(
      worker,
      { customerId: ctx.customer.id, step: 1 },
      new AbortController().signal,
    ),
  ).rejects.toThrow("queue unavailable");
  send.mockRestore();
  expect(await db.select().from(customerMigrationPayments)).toHaveLength(0);
  expect((await db.select().from(importedCustomers))[0]?.catchupStep).toBe(1);
  await storeEvent(db, {
    type: "invoice.paid",
    object: invoice({
      id: "in_oldest",
      status_transitions: { paid_at: 1790000000 },
    }),
  });
  await Promise.all([
    processCustomerActivation(
      worker,
      { customerId: ctx.customer.id, step: 1 },
      new AbortController().signal,
    ),
    processCustomerActivation(
      worker,
      { customerId: ctx.customer.id, step: 1 },
      new AbortController().signal,
    ),
  ]);
  expect((await db.select().from(importedCustomers))[0]?.catchupStep).toBe(2);
  expect((await run(ctx.customer.id, worker))?.activationStatus).toBe("active");
  expect(
    (await db.select().from(commissions)).map((row) => row.stripeInvoiceId),
  ).toEqual(["in_oldest"]);
});
it("dates a Checkout payment from when its money arrived, not its session", async () => {
  const ctx = await prepared();
  const session = {
    id: "cs_debit",
    livemode: false,
    mode: "payment",
    payment_status: "paid",
    customer: "cus_1",
    payment_intent: "pi_debit",
    currency: "usd",
    amount_total: 1000,
    created: 1_790_000_100,
  };
  const paid = session.created + 4 * 86_400;
  await storeEvent(db, {
    type: "checkout.session.async_payment_succeeded",
    object: session,
    created: paid,
  });
  const worker = deps({ "/v1/checkout/sessions": [session] });
  await activateCustomer(worker, {
    workspaceId: ctx.workspaceId,
    customerId: ctx.customer.id,
    userId: ctx.userId,
    revision: 0,
  });
  await run(ctx.customer.id, worker);
  const [earned] = await db.select().from(commissions);
  expect(earned?.paidAt).toEqual(new Date(paid * 1000));
});
