import { signupEmailHash } from "@dop/core";
import { createDb, providerEvents, referrals, signups } from "@dop/db";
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
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import { invoice, refund } from "../test/stripe-objects.ts";

// A customer credited only by the email they signed up under, in a program
// whose first payments earn more: the sale history has to be fetched for
// them as for anyone else.

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const EMAIL = "buyer@example.com";
const now = () => Math.floor(Date.now() / 1000) + 1;

async function signedUp() {
  const seeded = await seedProgram(db, {
    program: {
      commissionDuration: "lifetime",
      commissionInitialBasisPoints: 5_000,
      commissionInitialPayments: 1,
    },
  });
  await db.insert(signups).values({
    workspaceId: seeded.workspaceId,
    clickId: seeded.click.id,
    emailHash: signupEmailHash(seeded.workspaceId, EMAIL),
  });
  return seeded;
}

/** Processes an event, counting how often the sale history was asked for. */
async function send(type: string, object: Record<string, unknown>, at: number) {
  let fetches = 0;
  const event = await storeEvent(db, { type, object });
  await processStripeEvent(
    {
      db,
      logger,
      hashIp,
      stripeFor: async () =>
        historyStripe({
          charges: [sale("ch1", at)],
          invoices: { in_1: ["ch1"] },
          onRequest: (path) => {
            if (path === "/v1/charges") fetches += 1;
          },
        }),
    },
    event.id,
  );
  const [stored] = await db
    .select()
    .from(providerEvents)
    .where(eq(providerEvents.id, event.id));
  expect(stored?.processedAt).not.toBeNull();
  return fetches;
}

const checkout = (at: number, overrides: Record<string, unknown> = {}) => ({
  id: "cs_1",
  mode: "payment",
  payment_status: "paid",
  client_reference_id: null,
  customer: "cus_1",
  payment_intent: "pi_ch1",
  invoice: null,
  metadata: {},
  customer_details: { email: EMAIL },
  currency: "usd",
  amount_total: 5_880,
  created: at,
  ...overrides,
});

describe("an initial rate for a customer credited by their sign-up", () => {
  it.each(["order_2345678", "", "ada"])(
    "checks history and credits the first eligible Checkout field for '%s'",
    async (reference) => {
      const { click } = await signedUp();
      const at = now();
      const payment = checkout(at, {
        client_reference_id: reference,
        metadata: { dop_referral: click.id },
        customer_details: null,
      });
      expect(await send("checkout.session.completed", payment, at)).toBe(1);
      await send("checkout.session.async_payment_succeeded", payment, at);
      expect(await db.select().from(referrals)).toMatchObject([
        { source: "checkout", clickId: reference === "ada" ? null : click.id },
      ]);
      expect(await allCommissions(db)).toMatchObject([{ amount: 2_940n }]);
    },
  );

  it("earns the initial rate on their Checkout payment", async () => {
    await signedUp();
    const at = now();
    expect(
      await send("checkout.session.completed", checkout(at), at),
    ).toBeGreaterThan(0);
    expect(await db.select().from(referrals)).toMatchObject([
      { source: "signup", stripeCustomerId: "cus_1" },
    ]);
    expect(await allCommissions(db)).toMatchObject([{ amount: 2_940n }]);
  });

  it("earns the initial rate on an invoice naming their email", async () => {
    await signedUp();
    const at = now();
    await send(
      "invoice.paid",
      invoice({ created: at, status_transitions: { paid_at: at } }),
      at,
    );
    expect(await allCommissions(db)).toMatchObject([{ amount: 2_450n }]);
  });

  it("asks for no history for a customer nobody referred", async () => {
    await signedUp();
    const at = now();
    const stranger = checkout(at, {
      customer_details: { email: "someone@example.com" },
    });
    expect(await send("checkout.session.completed", stranger, at)).toBe(0);
    expect(await allCommissions(db)).toHaveLength(0);
  });
});

it.each([
  { reason: "expired", amount: 12550, refunded: 2510 },
  { reason: "suspended", amount: 4995, refunded: 1995 },
])(
  "uses metadata for a $reason click with a partial refund",
  async ({ reason, amount, refunded }) => {
    const seeded = await seedProgram(db, {
      clickedDaysAgo: reason === "expired" ? 100 : 0,
      status: reason === "suspended" ? "suspended" : "approved",
    });
    const bea = await addBea(db, seeded);
    const payment = checkout(now(), {
      client_reference_id: seeded.click.id,
      metadata: { dop_referral: "bea" },
      amount_total: amount,
    });
    const adjust = () =>
      deliver(
        db,
        "refund.created",
        refund({ payment_intent: "pi_ch1", amount: refunded }),
      );
    if (reason === "expired") await adjust();
    await deliver(db, "checkout.session.async_payment_succeeded", payment);
    await deliver(db, "checkout.session.completed", payment);
    if (reason === "suspended") await adjust();
    const rows = await allCommissions(db);
    expect(rows).toMatchObject([
      { affiliateId: bea.id, amount: BigInt(amount) / 5n },
    ]);
    expect(await netOf(db, rows[0]?.id ?? "")).toBe(
      BigInt(amount - refunded) / 5n,
    );
  },
);
