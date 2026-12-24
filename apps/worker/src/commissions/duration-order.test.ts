import { billingMonth } from "@dop/core";
import {
  affiliateRevenue,
  commissions,
  createDb,
  ledgerEntries,
  programs,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { reconcileConnection } from "../reconcile/reconcile.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
import {
  deliverProvider,
  polarOrder,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import {
  invoice,
  refund,
  renewal,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

// A program paying for a limited time counts from the customer's first
// payment, whichever payment's event is handled first.

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

type Program = Parameters<typeof seedProgram>[1];
const once: Program = { program: { commissionDuration: "once" } };
const months = (commissionMonths: number): Program => ({
  program: { commissionDuration: "months", commissionMonths },
});

/** The renewal a month on, for ten times as much. */
const bigRenewal = () => ({
  ...renewal("in_2", 1),
  amount_paid: 58_800,
  total: 58_800,
  total_excluding_tax: 49_000,
});

async function referred(options: Program) {
  const seeded = await seedProgram(db, options);
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(seeded.click.id),
  );
  return seeded;
}

/** What each payment's commission is worth now, by invoice. */
async function nets() {
  const rows = await allCommissions(db);
  const worth: Record<string, bigint> = {};
  for (const row of rows)
    worth[row.stripeInvoiceId ?? ""] = await netOf(db, row.id);
  return worth;
}

async function runDailyCheck(invoices: unknown[]) {
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("no connection");
  return reconcileConnection(
    {
      db,
      boss: createJobQueue(db),
      logger: createLogger("worker", "silent"),
      hashIp,
      stripeFor: () =>
        Promise.resolve(
          fakeStripe(({ path }) => ({
            status: 200,
            body: stripeList(path === "/v1/invoices" ? invoices : []),
          }))("rk_test_x"),
        ),
    },
    connection.id,
  );
}

describe("a limited reward when a renewal's event is handled first", () => {
  it.each([
    ["once", once],
    ["one month", months(1)],
  ])("pays only the first payment (%s)", async (_name, options) => {
    await referred(options);
    await deliver(db, "invoice.paid", bigRenewal());
    expect(await nets()).toEqual({ in_2: 9_800n });

    await deliver(db, "invoice.paid", invoice());
    expect(await nets()).toEqual({ in_1: 980n, in_2: 0n });

    // The correction is a new entry; what was earned stays on record.
    const [, late] = await allCommissions(db);
    expect(await ledgerOf(db, late?.id ?? "")).toEqual([
      { kind: "earned", amount: 9_800n },
      { kind: "superseded", amount: -9_800n },
    ]);
    expect(late?.earnedNotifiedAt).not.toBeNull();
  });

  it("bills us on the payment that earns, not the one it took the place of", async () => {
    const { workspaceId } = await referred(once);
    const revenueOf = async (index: number) => {
      const paidAt = (await allCommissions(db))[index]?.paidAt;
      if (!paidAt) throw new Error("no commission");
      const month = billingMonth(paidAt);
      const sales = { workspaceId, livemode: false, month };
      return (await affiliateRevenue(db, sales)).get("USD") ?? 0n;
    };
    await deliver(db, "invoice.paid", bigRenewal());
    expect(await revenueOf(0)).toBe(49_000n);

    // Now first by when it was paid, so the renewal's month brought in nothing.
    await deliver(db, "invoice.paid", invoice());
    expect(await revenueOf(0)).toBe(4_900n);
    expect(await revenueOf(1)).toBe(0n);
  });

  it("gives the same result as chronological order, and repeats change nothing", async () => {
    await referred(once);
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "invoice.paid", bigRenewal());
    expect(await nets()).toEqual({ in_1: 980n });

    await resetDatabase(url);
    await referred(once);
    await deliver(db, "invoice.paid", renewal("in_3", 2));
    await deliver(db, "invoice.paid", bigRenewal());
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "invoice.paid", bigRenewal());
    await deliver(db, "invoice.paid", invoice());
    expect(await nets()).toEqual({ in_1: 980n, in_2: 0n, in_3: 0n });
    await runDailyCheck([bigRenewal(), invoice()]);
    expect(await nets()).toEqual({ in_1: 980n, in_2: 0n, in_3: 0n });
  });

  it("keeps later payments still inside the months it pays for", async () => {
    await referred(months(2));
    await deliver(db, "invoice.paid", renewal("in_3", 2));
    await deliver(db, "invoice.paid", renewal("in_2", 1));
    await deliver(db, "invoice.paid", invoice());
    expect(await nets()).toEqual({ in_1: 980n, in_2: 980n, in_3: 0n });
  });

  it("doesn't bring a superseded commission back when its refund fails", async () => {
    await referred(once);
    await deliver(db, "invoice.paid", {
      ...renewal("in_2", 1),
      payment_intent: "pi_2",
    });
    await deliver(
      db,
      "refund.created",
      refund({ payment_intent: "pi_2", amount: 2_940 }),
    );
    await deliver(db, "invoice.paid", invoice());
    await deliver(
      db,
      "refund.failed",
      refund({ payment_intent: "pi_2", amount: 2_940, status: "failed" }),
    );
    expect(await nets()).toEqual({ in_1: 980n, in_2: 0n });
  });

  it("leaves a commission earned under a longer rule alone", async () => {
    const { program } = await referred({
      program: { commissionDuration: "lifetime" },
    });
    await deliver(db, "invoice.paid", renewal("in_2", 1));
    await db
      .update(programs)
      .set({ commissionDuration: "once" })
      .where(eq(programs.id, program.id));
    await deliver(db, "invoice.paid", invoice());
    expect(await nets()).toEqual({ in_2: 980n });
  });

  it("applies to Polar and Paddle payments too", async () => {
    const { click } = await seedProviderProgram(db, "polar", once);
    const order = (id: string, at: number) =>
      deliverProvider(db, {
        provider: "polar",
        type: "order.paid",
        data: polarOrder({
          id,
          created_at: new Date(at).toISOString(),
          metadata: { dop_referral: click.id },
        }),
      });
    const now = Date.now();
    await order("order-2", now + 20 * 60_000);
    await order("order-1", now + 60_000);
    const rows = await allCommissions(db);
    expect(rows.map((row) => row.providerPaymentId)).toEqual([
      "order-1",
      "order-2",
    ]);
    expect(await netOf(db, rows[0]?.id ?? "")).toBe(1_800n);
    expect(await netOf(db, rows[1]?.id ?? "")).toBe(0n);
  });
});

describe("the daily check and a limited reward", () => {
  it("credits the first of several missed invoices, however Stripe lists them", async () => {
    await referred(once);
    await runDailyCheck([bigRenewal(), invoice()]);
    expect(await nets()).toEqual({ in_1: 980n });
  });

  it("corrects for an earlier invoice whose event never reached us", async () => {
    await referred(once);
    await deliver(db, "invoice.paid", bigRenewal());
    await runDailyCheck([bigRenewal(), invoice()]);
    expect(await nets()).toEqual({ in_1: 980n, in_2: 0n });
  });

  it("doesn't rewrite what was settled before out-of-order payments were corrected", async () => {
    // As the old code left it: the renewal credited, and the first
    // invoice's event handled without earning.
    await referred(once);
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "invoice.paid", bigRenewal());
    const [first] = await allCommissions(db);
    if (!first) throw new Error("no commission");
    await db.execute("truncate ledger_entries cascade");
    await db.delete(commissions).where(eq(commissions.id, first.id));
    await db.insert(commissions).values({
      ...first,
      stripeInvoiceId: "in_2",
      paidAt: new Date(bigRenewal().created * 1000),
    });
    await db.insert(ledgerEntries).values({
      workspaceId: first.workspaceId,
      affiliateId: first.affiliateId,
      livemode: false,
      commissionId: first.id,
      kind: "earned",
      amount: first.amount,
      currency: "USD",
      idempotencyKey: `earned:${first.id}`,
    });
    const run = await runDailyCheck([bigRenewal(), invoice()]);
    expect(run?.fixed).toEqual({});
    expect(await nets()).toEqual({ in_2: 980n });
  });
});
