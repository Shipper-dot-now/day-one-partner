import { billingMonth } from "@dop/core";
import {
  affiliateRevenue,
  type Commission,
  createDb,
  ledgerEntries,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import {
  allCommissions,
  deliver,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
import {
  invoice,
  invoicePayment,
  refund,
  renewal,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 10 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** When the fixtures' first invoice (in_1) was paid. */
const PAID_AT = new Date(invoice().status_transitions.paid_at * 1000);

describe("customers credited by hand", () => {
  it("earn from the credit on, never for a payment before it", async () => {
    const { workspaceId, program, affiliate } = await seedProgram(db, {
      program: { commissionDuration: "lifetime" },
    });
    // Credited ten minutes after in_1 was paid: close enough that a tracked
    // referral would still earn on it, but a hand credit never does.
    await db.insert(referrals).values({
      workspaceId,
      programId: program.id,
      affiliateId: affiliate.id,
      livemode: false,
      stripeCustomerId: "cus_1",
      source: "manual",
      referredAt: new Date(PAID_AT.getTime() + 10 * 60_000),
    });
    await deliver(db, "invoice.paid", invoice());
    expect(await allCommissions(db)).toEqual([]);

    await deliver(db, "invoice.paid", renewal("in_2", 1));
    const [commission] = await allCommissions(db);
    expect(commission).toMatchObject({
      affiliateId: affiliate.id,
      stripeInvoiceId: "in_2",
      amount: 980n,
    });
  });
});

/** A referred customer's paid invoice (in_1, paid by pi_1): 980 earned. */
async function earned(): Promise<Commission> {
  const { click } = await seedProgram(db);
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(click.id),
  );
  await deliver(db, "invoice.paid", invoice());
  await deliver(db, "invoice_payment.paid", invoicePayment());
  const [commission] = await allCommissions(db);
  if (!commission) throw new Error("nothing earned");
  return commission;
}

/** What the API's adjustment route writes to the ledger. */
const adjustBy = (commission: Commission, amount: bigint) =>
  db.insert(ledgerEntries).values({
    workspaceId: commission.workspaceId,
    livemode: commission.livemode,
    affiliateId: commission.affiliateId,
    commissionId: commission.id,
    kind: "adjustment",
    amount,
    currency: commission.currency,
    idempotencyKey: `adjustment:${crypto.randomUUID()}`,
  });

describe("refunds of adjusted commissions", () => {
  it("take back the adjusted commission in proportion, and all of it in full", async () => {
    const commission = await earned();
    await adjustBy(commission, 200n);
    // Half the sale refunded: half of 1180.
    await deliver(db, "refund.created", refund({ id: "re_1", amount: 2_940 }));
    expect(await netOf(db, commission.id)).toBe(590n);
    await deliver(db, "refund.created", refund({ id: "re_2", amount: 2_940 }));
    expect(await ledgerOf(db, commission.id)).toEqual([
      { kind: "earned", amount: 980n },
      { kind: "adjustment", amount: 200n },
      { kind: "refund", amount: -590n },
      { kind: "refund", amount: -590n },
    ]);
  });

  it("never take back more than is left of a commission adjusted down", async () => {
    const commission = await earned();
    await adjustBy(commission, -980n);
    await deliver(db, "refund.created", refund());
    expect(await netOf(db, commission.id)).toBe(0n);
  });

  it("bill usage on the sale, not on the adjustment", async () => {
    const commission = await earned();
    const month = billingMonth(commission.paidAt);
    const revenue = () =>
      affiliateRevenue(db, {
        workspaceId: commission.workspaceId,
        livemode: false,
        month,
      });
    await adjustBy(commission, 200n);
    expect((await revenue()).get("USD")).toBe(4_900n);
    await deliver(db, "refund.created", refund({ id: "re_1", amount: 2_940 }));
    expect((await revenue()).get("USD")).toBe(2_450n);
  });

  it("bill nothing for a commission adjusted to nothing", async () => {
    const commission = await earned();
    await adjustBy(commission, -980n);
    const revenue = await affiliateRevenue(db, {
      workspaceId: commission.workspaceId,
      livemode: false,
      month: billingMonth(commission.paidAt),
    });
    expect(revenue.get("USD") ?? 0n).toBe(0n);
  });
});
