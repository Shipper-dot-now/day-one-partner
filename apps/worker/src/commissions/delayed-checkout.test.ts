import { clicks, createDb, ledgerBalances } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, deliver, hashIp } from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";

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
