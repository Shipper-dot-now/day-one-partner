import { createDb, providerEvents, stripeConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { type FakeRequest, fakeStripe, stripeList } from "@dop/stripe/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import {
  allCommissions,
  deliver,
  hashIp,
  netOf,
} from "../test/commission-harness.ts";
import { ACCOUNT, seedProgram } from "../test/fixtures.ts";
import {
  chargebeeCharge,
  dispute,
  invoice,
  refund,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";
import { reconcileConnection } from "./reconcile.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const boss = createJobQueue(db);

beforeEach(() => resetDatabase(url));
afterAll(async () => {
  await close();
});

/** What the fake Stripe lists for each endpoint; tests fill it in. */
type StripeData = Partial<Record<string, unknown[]>>;

function run(connectionId: string, data: StripeData) {
  const answer = ({ path }: FakeRequest) =>
    path in data
      ? { status: 200, body: stripeList(data[path] ?? []) }
      : { status: 200, body: stripeList([]) };
  return reconcileConnection(
    {
      db,
      boss,
      logger: createLogger("worker", "silent"),
      hashIp,
      stripeFor: () => Promise.resolve(fakeStripe(answer)("rk_test_x")),
    },
    connectionId,
  );
}

/** A connected program with customer cus_1 referred, nothing earned yet. */
async function referred() {
  const { click } = await seedProgram(db);
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(click.id),
  );
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("no connection");
  return connection.id;
}

describe("the daily check against Stripe", () => {
  it("earns on a paid invoice whose event never arrived, then finds everything matched", async () => {
    const connectionId = await referred();
    const first = await run(connectionId, { "/v1/invoices": [invoice()] });
    expect(first).toMatchObject({
      status: "fixed",
      checked: { invoices: 1 },
      fixed: { commissions: 1 },
    });
    expect(await allCommissions(db)).toHaveLength(1);

    const second = await run(connectionId, { "/v1/invoices": [invoice()] });
    expect(second).toMatchObject({ status: "matched", fixed: {} });
  });

  it("earns on a billing tool's payment that never earned, then finds everything matched", async () => {
    // Chargebee charged through Stripe, but the payment's event came before
    // the customer was credited, so nothing earned at the time.
    const connectionId = await referred();
    const first = await run(connectionId, {
      "/v1/charges": [chargebeeCharge()],
    });
    expect(first).toMatchObject({
      status: "fixed",
      checked: { payments: 1 },
      fixed: { commissions: 1 },
    });
    expect(await allCommissions(db)).toMatchObject([
      { stripePaymentIntentId: "pi_cb", amount: 1_980n },
    ]);

    const second = await run(connectionId, {
      "/v1/charges": [chargebeeCharge()],
    });
    expect(second).toMatchObject({ status: "matched", fixed: {} });
  });

  it("leaves a payment that paid a Stripe invoice to the invoice", async () => {
    const connectionId = await referred();
    const result = await run(connectionId, {
      "/v1/charges": [chargebeeCharge()],
      "/v1/invoice_payments": [
        { invoice: "in_1", payment: { payment_intent: "pi_cb" } },
      ],
    });
    expect(result).toMatchObject({ checked: { payments: 1 }, fixed: {} });
    expect(await allCommissions(db)).toEqual([]);
  });

  it("reverses a refund it missed, learning which invoice the payment paid", async () => {
    const connectionId = await referred();
    await deliver(db, "invoice.paid", invoice());
    const result = await run(connectionId, {
      "/v1/refunds": [refund()],
      "/v1/invoice_payments": [
        { invoice: "in_1", payment: { payment_intent: "pi_1" } },
      ],
    });
    expect(result?.fixed).toEqual({ refunds: 1 });
    const [commission] = await allCommissions(db);
    expect(await netOf(db, commission?.id ?? "")).toBe(0n);
  });

  it("reverses a lost dispute and leaves open ones to their events", async () => {
    const connectionId = await referred();
    await deliver(db, "invoice.paid", invoice({ payment_intent: "pi_1" }));
    const result = await run(connectionId, {
      "/v1/disputes": [
        dispute({ status: "lost" }),
        dispute({ id: "dp_2", status: "needs_response" }),
      ],
    });
    expect(result).toMatchObject({
      checked: { disputes: 2 },
      fixed: { disputes: 1 },
    });
  });

  it("stores events the webhook missed, to be processed like any other", async () => {
    const connectionId = await referred();
    const missed = {
      id: "evt_missed",
      object: "event",
      type: "customer.created",
      livemode: false,
      created: 1_790_000_000,
      data: { object: { id: "cus_2", metadata: {} } },
    };
    const result = await run(connectionId, { "/v1/events": [missed] });
    expect(result?.fixed).toEqual({ events: 1 });
    const stored = await db.select().from(providerEvents);
    expect(stored.map((e) => e.providerEventId)).toContain("evt_missed");
    expect(
      stored.find((e) => e.providerEventId === "evt_missed")?.providerAccountId,
    ).toBe(ACCOUNT);
  });

  it("records a run it couldn't finish, with the reason", async () => {
    const connectionId = await referred();
    const result = await reconcileConnection(
      {
        db,
        boss,
        logger: createLogger("worker", "silent"),
        hashIp,
        stripeFor: () => Promise.reject(new Error("Stripe is unavailable")),
      },
      connectionId,
    );
    expect(result).toMatchObject({
      status: "failed",
      error: "Stripe is unavailable",
    });
  });
});
