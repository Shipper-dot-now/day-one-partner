import {
  clicks,
  createDb,
  ledgerBalances,
  referralCodes,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  netOf,
} from "../test/commission-harness.ts";
import { addBea, seedProgram, storeEvent } from "../test/fixtures.ts";
import { refund } from "../test/stripe-objects.ts";

// Bank debits and vouchers: Checkout completes unpaid, and the money
// arrives days later, in an event of its own.

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const seconds = (iso: string) => Date.parse(iso) / 1000;
const ORDERED = "2026-12-18T10:00:00Z";
const PAID = "2026-12-22T10:00:00Z";

const session = (clickId: string | null, overrides = {}) => ({
  id: "cs_1",
  mode: "payment",
  payment_status: "unpaid",
  client_reference_id: clickId,
  customer: "cus_1",
  payment_intent: "pi_1",
  invoice: null,
  metadata: {},
  currency: "usd",
  amount_total: 5_880,
  created: seconds(ORDERED),
  ...overrides,
});

/** The payment's own event, recorded days after the session was made. */
async function paidLater(clickId: string | null) {
  const event = await storeEvent(db, {
    type: "checkout.session.async_payment_succeeded",
    object: session(clickId, { payment_status: "paid" }),
    created: seconds(PAID),
  });
  await processStripeEvent({ db, logger, hashIp }, event.id);
}

async function seeded() {
  const program = await seedProgram(db, { program: { holdDays: 2 } });
  await db
    .update(clicks)
    .set({ createdAt: new Date("2026-12-18T09:59:00Z") })
    .where(eq(clicks.id, program.click.id));
  return program;
}

describe("a Checkout payment that succeeds days after its session", () => {
  it("holds the commission from when the money arrived", async () => {
    const { click, workspaceId } = await seeded();
    await deliver(db, "checkout.session.completed", session(click.id));
    expect(await allCommissions(db)).toHaveLength(0);
    await paidLater(click.id);
    expect(await allCommissions(db)).toMatchObject([
      {
        amount: 1_176n,
        paidAt: new Date(PAID),
        dueAt: new Date("2026-12-24T10:00:00Z"),
      },
    ]);
    const [balance] = await ledgerBalances(db, {
      livemode: false,
      workspaceId,
      now: new Date("2026-12-22T10:01:00Z"),
    });
    expect(balance).toMatchObject({ pending: 1_176n, due: 0n });
  });

  it("dates it the same when the customer is credited afterwards", async () => {
    const { click } = await seeded();
    await deliver(db, "checkout.session.completed", session(null));
    await paidLater(null);
    await deliver(db, "customer.updated", {
      id: "cus_1",
      created: seconds(ORDERED),
      metadata: { dop_referral: click.id },
    });
    expect(await allCommissions(db)).toMatchObject([
      { paidAt: new Date(PAID), dueAt: new Date("2026-12-24T10:00:00Z") },
    ]);
  });
});

it.each(["before", "after"])(
  "ignores a failed one time attempt reported %s another affiliate's paid checkout",
  async (order) => {
    const program = await seeded();
    const bea = await addBea(db, program);
    const [code] = await db
      .select()
      .from(referralCodes)
      .where(eq(referralCodes.affiliateId, bea.id));
    if (!code) throw new Error("Missing second affiliate code");
    const [visit] = await db
      .insert(clicks)
      .values({
        workspaceId: program.workspaceId,
        programId: program.program.id,
        affiliateId: bea.id,
        referralCodeId: code.id,
        createdAt: new Date(seconds(PAID) * 1000 - 1000),
      })
      .returning();
    if (!visit) throw new Error("Missing second click");
    const failed = session(program.click.id);
    const failure = () =>
      deliver(db, "checkout.session.async_payment_failed", failed);
    await deliver(db, "checkout.session.completed", failed);
    if (order === "before") await failure();
    expect(await db.select().from(referrals)).toEqual([]);
    expect(await allCommissions(db)).toEqual([]);
    await deliver(
      db,
      "checkout.session.completed",
      session(visit.id, {
        id: "cs_retry",
        payment_status: "paid",
        payment_intent: "pi_retry",
        created: seconds(PAID),
      }),
    );
    if (order === "after") await failure();
    await deliver(db, "checkout.session.completed", failed);
    await failure();
    expect(await db.select().from(referrals)).toMatchObject([
      { affiliateId: bea.id, clickId: visit.id },
    ]);
    expect(await allCommissions(db)).toMatchObject([
      { affiliateId: bea.id, amount: 1176n, stripePaymentIntentId: "pi_retry" },
    ]);
  },
);

it.each(["no_payment_required", "paid"])(
  "ignores an empty checkout marked %s before a paid retry",
  async (payment_status) => {
    const program = await seeded();
    const bea = await addBea(db, program);
    await deliver(
      db,
      "checkout.session.completed",
      session(null, {
        payment_status,
        metadata: { dop_referral: program.click.id },
        amount_total: 0,
        payment_intent: null,
      }),
    );
    expect(await db.select().from(referrals)).toEqual([]);
    await deliver(
      db,
      "checkout.session.completed",
      session("bea", {
        id: "cs_purchase",
        payment_intent: "pi_purchase",
        payment_status: "paid",
        amount_total: 7635,
        created: seconds(PAID),
      }),
    );
    expect(await allCommissions(db)).toMatchObject([
      { affiliateId: bea.id, amount: 1527n },
    ]);
  },
);

it("preserves a partial refund when a late unpaid completion and failure follow success", async () => {
  const program = await seeded();
  await addBea(db, program);
  await deliver(
    db,
    "refund.created",
    refund({ payment_intent: "pi_1", amount: 1470 }),
  );
  await paidLater(program.click.id);
  const stale = session(null, {
    payment_intent: "pi_failed",
    id: "cs_failed",
    metadata: { dop_referral: "bea" },
  });
  await deliver(db, "checkout.session.completed", stale);
  await deliver(db, "checkout.session.async_payment_failed", stale);
  await paidLater(program.click.id);
  const rows = await allCommissions(db);
  expect(rows).toMatchObject([
    { affiliateId: program.affiliate.id, amount: 1176n },
  ]);
  expect(await netOf(db, rows[0]?.id ?? "")).toBe(882n);
});
