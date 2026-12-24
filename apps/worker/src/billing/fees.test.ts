import { money } from "@dop/core";
import { billingCharges, createDb, queueJobs, workspaceBilling } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import type { BillingConfig } from "@dop/stripe";
import { type FakeRequest, fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { billingEvent, ownersTold, saleCommission } from "../test/billing.ts";
import { seedProgram } from "../test/fixtures.ts";
import { processBillingEvent } from "./events.ts";
import { collectMonthlyFees } from "./fees.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const logger = createLogger("worker", "silent");
const fixedFee: BillingConfig = {
  priceId: "price_zero",
  plan: {
    model: "monthly_fee",
    freeUpTo: money(500_000n, "USD"),
    fee: money(4_900n, "USD"),
  },
  basis: "affiliate_revenue",
};
const oct = (day: number) => new Date(Date.UTC(2026, 9, day, 12));
const PAY_URL = "https://invoice.stripe.test/in_1";

/**
 * Our Stripe account, whose card payments succeed or are declined, and
 * where a fee invoice read back later stands `later`.
 */
function ourStripe(payment: "ok" | "declined", later = "open") {
  const requests: FakeRequest[] = [];
  const invoice = (fields: Record<string, unknown>) => ({
    id: "in_1",
    object: "invoice",
    metadata: { kind: "usage_fee", month: "2026-10" },
    total: 4_900,
    status: "open",
    hosted_invoice_url: PAY_URL,
    lines: stripeList([
      { amount: 4_900, metadata: { kind: "usage_fee", month: "2026-10" } },
    ]),
    ...fields,
  });
  const stripe = fakeStripe((request) => {
    requests.push(request);
    const { method, path } = request;
    if (method === "GET" && path === "/v1/invoices")
      return { status: 200, body: stripeList([]) };
    if (path === "/v1/invoices")
      return {
        status: 200,
        body: invoice({ total: 0, status: "draft", lines: stripeList([]) }),
      };
    if (method === "GET" && path === "/v1/invoices/in_1")
      return { status: 200, body: invoice({ status: later }) };
    if (path === "/v1/invoiceitems")
      return { status: 200, body: { id: "ii_1", object: "invoiceitem" } };
    if (path.endsWith("/pay") && payment === "declined")
      return {
        status: 402,
        body: { error: { type: "card_error", code: "card_declined" } },
      };
    if (path.endsWith("/pay"))
      return { status: 200, body: invoice({ status: "paid" }) };
    return { status: 200, body: invoice({}) };
  })("sk_test_ours");
  const posts = () => requests.filter((r) => r.method === "POST").length;
  return { stripe, posts };
}

/** A paying subscriber with $7,000 of referred revenue in October. */
async function subscriber(sales = 700_000n) {
  const seeded = await seedProgram(db);
  await db.insert(workspaceBilling).values({
    workspaceId: seeded.workspaceId,
    livemode: false,
    stripeCustomerId: "cus_ours",
    stripeSubscriptionId: "sub_1",
    subscriptionStatus: "active",
  });
  await saleCommission(db, seeded, { base: sales, paidAt: oct(10) });
  return seeded;
}

describe("collectMonthlyFees", () => {
  it("charges the fee as soon as the month goes over, once", async () => {
    await subscriber();
    const { stripe, posts } = ourStripe("ok");
    const deps = {
      db,
      livemode: false,
      billing: fixedFee,
      billingStripe: stripe,
    };
    // Recorded, but nobody has been emailed about it yet.
    expect((await collectMonthlyFees(deps, { now: oct(12) })).charged).toBe(0);
    expect(posts()).toBe(0);
    await ownersTold(db);
    expect(await collectMonthlyFees(deps, { now: oct(12) })).toEqual({
      charged: 1,
      failed: 0,
    });
    const [charge] = await db.select().from(billingCharges);
    expect(charge).toMatchObject({
      month: "2026-10",
      amount: 4_900n,
      standalone: true,
      stripeInvoiceId: "in_1",
      settledAt: oct(12),
    });
    const sent = posts();
    expect(await collectMonthlyFees(deps, { now: oct(13) })).toEqual({
      charged: 0,
      failed: 0,
    });
    expect(posts()).toBe(sent);
  });

  it("charges nothing while the month is under the limit", async () => {
    await subscriber(400_000n);
    const { stripe, posts } = ourStripe("ok");
    await collectMonthlyFees(
      { db, livemode: false, billing: fixedFee, billingStripe: stripe },
      { now: oct(12) },
    );
    expect(await db.select().from(billingCharges)).toEqual([]);
    expect(posts()).toBe(0);
  });

  it("keeps a declined fee unpaid until its invoice is paid", async () => {
    const seeded = await subscriber();
    const { stripe, posts } = ourStripe("declined");
    const deps = {
      db,
      livemode: false,
      billing: fixedFee,
      billingStripe: stripe,
    };
    await collectMonthlyFees(deps, { now: oct(12) });
    await ownersTold(db);
    await collectMonthlyFees(deps, { now: oct(12) });
    const [declined] = await db.select().from(billingCharges);
    expect(declined).toMatchObject({ payUrl: PAY_URL, settledAt: null });

    // Stripe retries it; we don't try the card again on every sale.
    const sent = posts();
    await collectMonthlyFees(deps, { now: oct(13) });
    expect(posts()).toBe(sent);

    // Some other invoice claiming the month settles nothing.
    const other = await billingEvent(db, {
      type: "invoice.paid",
      created: oct(14),
      object: {
        id: "in_other",
        metadata: {
          kind: "usage_fee",
          month: "2026-10",
          workspaceId: seeded.workspaceId,
        },
      },
    });
    await processBillingEvent({ db, logger }, other.id);
    expect((await db.select().from(billingCharges))[0]?.settledAt).toBeNull();

    const paid = await billingEvent(db, {
      type: "invoice.paid",
      created: oct(14),
      object: {
        id: "in_1",
        metadata: {
          kind: "usage_fee",
          month: "2026-10",
          workspaceId: seeded.workspaceId,
        },
      },
    });
    await processBillingEvent({ db, logger }, paid.id);
    const [settled] = await db.select().from(billingCharges);
    expect(settled?.settledAt).toEqual(oct(14));
  });

  it("finishes a fee a crash left claimed, whatever its month", async () => {
    const seeded = await subscriber();
    await db.insert(billingCharges).values({
      workspaceId: seeded.workspaceId,
      livemode: false,
      month: "2026-10",
      usage: 700_000n,
      amount: 4_900n,
      standalone: true,
    });
    await ownersTold(db);
    const { stripe } = ourStripe("ok");
    const now = new Date(Date.UTC(2026, 11, 20));
    expect(
      await collectMonthlyFees(
        { db, livemode: false, billing: fixedFee, billingStripe: stripe },
        { now },
      ),
    ).toEqual({ charged: 1, failed: 0 });
    const [charge] = await db.select().from(billingCharges);
    expect(charge?.settledAt).toEqual(now);
  });
});

describe("fees owed without a paying card", () => {
  it("are recorded while the card is gone, and charged once it's back", async () => {
    const seeded = await subscriber();
    await db
      .update(workspaceBilling)
      .set({ subscriptionStatus: "canceled" })
      .where(eq(workspaceBilling.workspaceId, seeded.workspaceId));
    const { stripe, posts } = ourStripe("ok");
    const deps = {
      db,
      livemode: false,
      billing: fixedFee,
      billingStripe: stripe,
    };
    await collectMonthlyFees(deps, { now: oct(20) });
    expect(await db.select().from(billingCharges)).toMatchObject([
      { month: "2026-10", stripeInvoiceId: null, settledAt: null },
    ]);
    expect(posts()).toBe(0);

    await ownersTold(db);
    // Back with a card in November: October's fee is still owed.
    await db
      .update(workspaceBilling)
      .set({ subscriptionStatus: "active" })
      .where(eq(workspaceBilling.workspaceId, seeded.workspaceId));
    const now = new Date(Date.UTC(2026, 10, 10));
    expect(
      await collectMonthlyFees(deps, { now, workspaceId: seeded.workspaceId }),
    ).toEqual({ charged: 1, failed: 0 });
  });

  it("are settled by the daily read-back when a webhook went missing", async () => {
    await subscriber();
    const declined = ourStripe("declined");
    const deps = {
      db,
      livemode: false,
      billing: fixedFee,
      billingStripe: declined.stripe,
    };
    await collectMonthlyFees(deps, { now: oct(12) });
    await ownersTold(db);
    await collectMonthlyFees(deps, { now: oct(12) });
    const paidLater = ourStripe("declined", "paid");
    await collectMonthlyFees(
      { ...deps, billingStripe: paidLater.stripe },
      { now: oct(13) },
    );
    const [charge] = await db.select().from(billingCharges);
    expect(charge?.settledAt).toEqual(oct(13));
  });
});

describe("a card that starts paying", () => {
  it("has its fees checked and held sales credited straight away", async () => {
    const seeded = await seedProgram(db);
    await db.insert(workspaceBilling).values({
      workspaceId: seeded.workspaceId,
      livemode: false,
      stripeCustomerId: "cus_ours",
    });
    const active = await billingEvent(db, {
      type: "customer.subscription.created",
      created: oct(2),
      object: { id: "sub_1", customer: "cus_ours", status: "active" },
    });
    await processBillingEvent(
      { db, logger, boss: createJobQueue(db) },
      active.id,
    );
    const queued = await db.select().from(queueJobs);
    expect(queued.map(({ name, data }) => ({ name, data }))).toEqual(
      expect.arrayContaining([
        { name: "usage-recount", data: { workspaceId: seeded.workspaceId } },
        { name: "billing-resume", data: { workspaceId: seeded.workspaceId } },
      ]),
    );
  });
});
