import { createDb, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { allCommissions, deliver, netOf } from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
import { invoice, refund } from "../test/stripe-objects.ts";

// Stripe doesn't promise event order: a one-off Checkout payment can be
// handled before the event that says who referred its customer.

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const CREATED = 1_790_000_000;

const oneOff = (overrides: Record<string, unknown> = {}) => ({
  id: "cs_1",
  mode: "payment",
  payment_status: "paid",
  client_reference_id: null,
  customer: "cus_1",
  payment_intent: "pi_1",
  invoice: null,
  metadata: {},
  currency: "usd",
  amount_total: 5_880,
  created: CREATED + 100,
  ...overrides,
});

const customer = (clickId: string, created = CREATED) => ({
  id: "cus_1",
  created,
  metadata: { dop_referral: clickId },
});

describe("a one-off Checkout payment handled before its customer's referral", () => {
  it("earns once the customer is credited, as in the other order", async () => {
    const { click } = await seedProgram(db);
    await deliver(db, "checkout.session.completed", oneOff());
    expect(await allCommissions(db)).toHaveLength(0);
    await deliver(db, "customer.created", customer(click.id));
    expect(await allCommissions(db)).toMatchObject([
      { stripePaymentIntentId: "pi_1", amount: 1_176n },
    ]);
    // Told about the customer again, nothing more is earned.
    await deliver(db, "customer.updated", customer(click.id));
    expect(await allCommissions(db)).toHaveLength(1);
  });

  it("applies a refund that came before the referral too", async () => {
    const { click } = await seedProgram(db);
    await deliver(db, "checkout.session.completed", oneOff());
    await deliver(db, "refund.created", refund());
    await deliver(db, "customer.created", customer(click.id));
    const [commission] = await allCommissions(db);
    expect(commission?.amount).toBe(1_176n);
    expect(await netOf(db, commission?.id ?? "")).toBe(0n);
  });

  it("pays a first-payment-only program on the real first of invoices and one-off payments", async () => {
    const { click } = await seedProgram(db, {
      program: { commissionDuration: "once" },
    });
    await deliver(
      db,
      "invoice.paid",
      invoice({
        created: CREATED + 200,
        status_transitions: { paid_at: CREATED + 200 },
      }),
    );
    await deliver(db, "checkout.session.completed", oneOff());
    await deliver(db, "customer.created", customer(click.id));
    expect(await allCommissions(db)).toMatchObject([
      { stripePaymentIntentId: "pi_1" },
    ]);
  });

  it("counts the payment that carries the referral among them", async () => {
    const { click } = await seedProgram(db, {
      program: { commissionDuration: "once" },
    });
    await deliver(
      db,
      "checkout.session.completed",
      oneOff({ id: "cs_2", payment_intent: "pi_2", created: CREATED + 900 }),
    );
    await deliver(
      db,
      "checkout.session.completed",
      oneOff({ client_reference_id: click.id }),
    );
    expect(await allCommissions(db)).toMatchObject([
      { stripePaymentIntentId: "pi_1" },
    ]);
  });

  it("still earns nothing on what was paid well before the referral", async () => {
    await seedProgram(db);
    await deliver(db, "checkout.session.completed", oneOff());
    await deliver(db, "customer.updated", customer("ada", CREATED + 86_400));
    expect(await db.select().from(referrals)).toHaveLength(1);
    expect(await allCommissions(db)).toHaveLength(0);
  });
});
