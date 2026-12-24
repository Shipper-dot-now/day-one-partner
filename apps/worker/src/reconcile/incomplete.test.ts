import { createDb, programs, stripeConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import {
  allCommissions,
  deliver,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
import { sale } from "../test/initial-rate-fixtures.ts";
import {
  dispute,
  invoice,
  invoicePayment,
  refund,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";
import { reconcileConnection } from "./reconcile.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const at = 1_790_000_000;
const customer = "cus_2";

const charges = ["a", "b", "c"].map((id, i) =>
  sale(id, at + i * 30, {
    customer,
    invoice: id === "c" ? "in_good" : "in_split",
  }),
);

async function setup() {
  const { program, click } = await seedProgram(db, {
    program: { commissionDuration: "lifetime" },
  });
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(click.id),
  );
  await deliver(db, "invoice.paid", invoice({ payment_intent: "pi_1" }));
  await deliver(db, "checkout.session.completed", {
    ...subscriptionCheckout(click.id),
    customer,
  });
  await db
    .update(programs)
    .set({ commissionInitialBasisPoints: 5000, commissionInitialPayments: 1 })
    .where(eq(programs.id, program.id));
  const [connection] = await db.select().from(stripeConnections);
  const [earned] = await allCommissions(db);
  if (!connection || !earned) throw new Error("Missing fixtures");
  return { connection, earned };
}

it.each(["split", "external", "listing", "refund"])(
  "continues independent repairs after %s failure and reports incomplete coverage",
  async (failure) => {
    const { connection, earned } = await setup();
    const invalidRefund = failure === "refund" ? [{ id: "invalid" }] : [];
    const stripe = fakeStripe(({ path, query }) => {
      const second = query.get("customer") === customer;
      if (failure === "listing" && path === "/v1/invoices" && !second)
        return {
          status: 403,
          body: { error: { message: "invoices unavailable" } },
        };
      const broken = ["split", "external"].includes(failure);
      const bad = invoice({ id: "in_split", customer });
      const good = invoice({
        id: "in_good",
        customer,
        status_transitions: { paid_at: at + 60 },
      });
      const payments = [
        invoicePayment("in_split", "pi_a"),
        invoicePayment("in_split", "pi_b"),
      ];
      const split =
        failure === "external"
          ? [{ payment: { type: "payment_record" } }]
          : payments;
      const listed = broken ? [bad, good] : [good];
      const data: Record<string, unknown[]> = {
        "/v1/invoices": second ? listed : [],
        "/v1/charges": second ? charges : [],
        "/v1/invoice_payments":
          query.get("invoice") === "in_good"
            ? [invoicePayment("in_good", "pi_c")]
            : split,
        "/v1/refunds": [...invalidRefund, refund({ amount: 2940 })],
        "/v1/disputes": [dispute({ status: "lost", amount: 2940 })],
      };

      return { status: 200, body: stripeList(data[path] ?? []) };
    })("rk_test_repair");
    const run = () =>
      reconcileConnection(
        {
          db,
          boss: createJobQueue(db),
          logger: createLogger("worker", "silent"),
          hashIp,
          stripeFor: async () => stripe,
        },
        connection.id,
      );
    const first = await run();
    expect(first).toMatchObject({
      status: "failed",
      error: expect.any(String),
      fixed: { commissions: 1, refunds: 1, disputes: 1 },
    });
    const retried = await run();
    expect(retried?.status).toBe("failed");
    expect(retried?.fixed).toEqual({});
    expect(await netOf(db, earned.id)).toBe(0n);
    expect(await ledgerOf(db, earned.id)).toHaveLength(3);
    expect(
      (await allCommissions(db)).map((row) => row.stripeInvoiceId),
    ).toEqual(["in_1", "in_good"]);
  },
);

it.each([
  { missing: "first", amount: 1470, balance: 735n },
  { missing: "last", amount: 4410, balance: 245n },
])(
  "defers a split with its $missing charge absent while repairing a $amount refund",
  async ({ missing, amount, balance }) => {
    const { connection, earned } = await setup();
    const linked = [
      invoicePayment("in_split", "pi_a"),
      invoicePayment("in_split", "pi_unseen"),
    ];
    if (missing === "first") linked.reverse();
    const stripe = fakeStripe(({ path, query }) => {
      const second = query.get("customer") === customer;
      const listed: Record<string, unknown[]> = {
        "/v1/invoices": second ? [invoice({ id: "in_split", customer })] : [],
        "/v1/charges": second ? charges.slice(0, 1) : [],
        "/v1/invoice_payments": linked,
        "/v1/refunds": [refund({ amount })],
      };
      return { status: 200, body: stripeList(listed[path] ?? []) };
    })("rk_test_repair");
    const run = () =>
      reconcileConnection(
        {
          db,
          boss: createJobQueue(db),
          logger: createLogger("worker", "silent"),
          hashIp,
          stripeFor: async () => stripe,
        },
        connection.id,
      );
    const first = await run();
    expect(await allCommissions(db)).toHaveLength(1);
    expect(first).toMatchObject({ status: "failed", fixed: { refunds: 1 } });
    expect(await run()).toMatchObject({ status: "failed", fixed: {} });
    expect(await allCommissions(db)).toHaveLength(1);
    expect(await netOf(db, earned.id)).toBe(balance);
    expect(await ledgerOf(db, earned.id)).toHaveLength(2);
  },
);
