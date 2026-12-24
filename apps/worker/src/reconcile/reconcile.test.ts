import {
  createDb,
  providerEvents,
  referrals,
  stripeConnections,
} from "@dop/db";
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
  invoicePayment,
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

  it("uses an expanded invoice link to repair a partial refund exactly once", async () => {
    const connectionId = await referred();
    await deliver(db, "invoice.paid", invoice());
    const data = {
      "/v1/refunds": [refund({ amount: 1500 })],
      "/v1/invoice_payments": [
        { invoice: { id: "in_1" }, payment: { payment_intent: "pi_1" } },
      ],
    };
    expect((await run(connectionId, data))?.fixed).toEqual({ refunds: 1 });
    expect((await run(connectionId, data))?.fixed).toEqual({});
    const [row] = await allCommissions(db);
    expect(await netOf(db, row?.id ?? "")).toBe(730n);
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

it("repairs a capture handled before credit exactly once even after a later invoice earned", async () => {
  const { workspaceId, affiliate, program } = await seedProgram(db, {
    program: { commissionDuration: "once" },
  });
  await deliver(db, "charge.succeeded", chargebeeCharge());
  await db.insert(referrals).values({
    workspaceId,
    affiliateId: affiliate.id,
    programId: program.id,
    livemode: false,
    stripeCustomerId: "cus_1",
    source: "customer_metadata",
  });
  await deliver(
    db,
    "invoice.paid",
    invoice({ status_transitions: { paid_at: 1_790_000_200 } }),
  );
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("no connection");
  const data = { "/v1/charges": [chargebeeCharge()] };
  expect((await run(connection.id, data))?.fixed).toEqual({ commissions: 1 });
  expect((await run(connection.id, data))?.fixed).toEqual({});
  const rows = await allCommissions(db);
  expect(await Promise.all(rows.map((row) => netOf(db, row.id)))).toEqual([
    1_980n,
    0n,
  ]);
});

it("keeps a recorded failure when repair sees a stale refund on the same payment", async () => {
  const connectionId = await referred();
  await deliver(db, "invoice.paid", invoice({ payment_intent: "pi_1" }));
  await deliver(
    db,
    "refund.failed",
    refund({ amount: 1500, status: "failed" }),
  );
  const data = {
    "/v1/refunds": [
      refund({ amount: 1500, status: "pending" }),
      refund({ id: "re_other", amount: 600 }),
    ],
  };
  expect((await run(connectionId, data))?.fixed).toEqual({ refunds: 2 });
  expect((await run(connectionId, data))?.status).toBe("matched");
  const [row] = await allCommissions(db);
  expect(await netOf(db, row?.id ?? "")).toBe(880n);
});

it.each(["link", "embedded", "standalone", "listing", "reinstated", "open"])(
  "settles stored movements before reporting a repaired payment matched (%s)",
  async (source) => {
    const id = await referred();
    const standalone = source === "standalone";
    const payment_intent = standalone ? "pi_cb" : "pi_1";
    const raw = dispute({ payment_intent, amount: standalone ? 9900 : 5880 });
    if (source === "link" || source === "open" || source === "reinstated")
      await deliver(db, "invoice_payment.paid", invoicePayment());
    if (source === "reinstated")
      await deliver(db, "charge.dispute.funds_reinstated", raw);
    await db.insert(providerEvents).values({
      provider: "stripe",
      providerEventId: "evt_live",
      livemode: true,
      providerAccountId: ACCOUNT,
      type: "charge.dispute.funds_withdrawn",
      payload: { data: { object: dispute({ id: "dp_live", payment_intent }) } },
    });
    if (source !== "open")
      await deliver(db, "charge.dispute.funds_withdrawn", raw);
    await deliver(
      db,
      "refund.created",
      refund({ payment_intent, amount: standalone ? 4950 : 2940 }),
    );
    const data = {
      "/v1/invoices": standalone
        ? []
        : [invoice(source === "embedded" ? { payment_intent } : {})],
      "/v1/charges": standalone ? [chargebeeCharge()] : [],
      "/v1/disputes": ["link", "listing", "open"].includes(source) ? [raw] : [],
      "/v1/invoice_payments": source === "listing" ? [invoicePayment()] : [],
    };
    expect((await run(id, data))?.status).toBe("fixed");
    const [row] = await allCommissions(db);
    if (!row) throw new Error("Missing award");
    const expected = ["reinstated", "open"].includes(source) ? 490n : 0n;
    expect(await netOf(db, row.id)).toBe(expected);
    expect((await run(id, data))?.status).toBe("matched");
    expect(await netOf(db, row.id)).toBe(expected);
  },
);
