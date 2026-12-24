import {
  commissions,
  createDb,
  ledgerEntries,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, hashIp, netOf } from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import { invoice, subscriptionCheckout } from "../test/stripe-objects.ts";
import { reconcileConnection } from "./reconcile.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
const AT = 1_790_000_000;
const initialRule = {
  commissionDuration: "lifetime",
  commissionInitialBasisPoints: 5_000,
  commissionInitialPayments: 1,
} as const;
const charges = [sale("ch_second", AT + 60), sale("ch_first", AT)];
const invoiceSales = { in_1: ["ch_first"], in_2: ["ch_second"] };
const paid = (id: string, at: number, intent: string) =>
  invoice({ id, payment_intent: intent, status_transitions: { paid_at: at } });
const invoices = [
  paid("in_1", AT, "pi_ch_first"),
  paid("in_2", AT + 60, "pi_ch_second"),
];
const boss = createJobQueue(db);

beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** Stripe as reconciliation sees it: paid invoices plus verified history. */
function stripeWith(requests: string[]) {
  return fakeStripe(({ path, query }) => {
    requests.push(`${path}?${query.toString()}`);
    if (path === "/v1/invoices") {
      return { status: 200, body: stripeList(invoices) };
    }
    if (path === "/v1/charges") {
      return { status: 200, body: stripeList(charges) };
    }
    if (path === "/v1/invoice_payments") {
      // By invoice, or which invoice a payment paid.
      const paidBy = query.get("payment[payment_intent]");
      const payments = Object.entries(invoiceSales).flatMap(([id, sales]) =>
        sales.map((charge) => ({
          id: `ip_${charge}`,
          invoice: id,
          status: "paid",
          payment: { type: "payment_intent", payment_intent: `pi_${charge}` },
        })),
      );
      return {
        status: 200,
        body: stripeList(
          payments.filter((payment) =>
            paidBy
              ? payment.payment.payment_intent === paidBy
              : payment.invoice === query.get("invoice"),
          ),
        ),
      };
    }
    return { status: 200, body: stripeList([]) };
  })("rk_test_reconcile");
}

async function reconcile(requests: string[] = []) {
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("no connection");
  return reconcileConnection(
    {
      db,
      boss,
      logger,
      hashIp,
      stripeFor: async () => stripeWith(requests),
    },
    connection.id,
  );
}

async function send(type: string, object: Record<string, unknown>) {
  const event = await storeEvent(db, { type, object });
  await processStripeEvent(
    {
      db,
      logger,
      hashIp,
      stripeFor: async () => historyStripe({ charges, invoices: invoiceSales }),
    },
    event.id,
  );
}

async function referred(program: Record<string, unknown> = initialRule) {
  const seeded = await seedProgram(db, { program });
  await send(
    "checkout.session.completed",
    subscriptionCheckout(seeded.click.id),
  );
}

/** Payment history lookups, apart from the daily payment check's own. */
const historyCalls = (requests: string[]) =>
  requests.filter(
    (request) =>
      (request.startsWith("/v1/charges") &&
        !request.includes("created%5Bgte%5D")) ||
      (request.startsWith("/v1/invoice_payments") &&
        !request.includes("payment%5Bpayment_intent%5D")),
  );

describe("reconciling initial-rate programs", () => {
  it("earns missed invoices at the rate for each sale's ordinal", async () => {
    await referred();
    const run = await reconcile();
    expect(run).toMatchObject({
      status: "fixed",
      checked: { invoices: 2 },
      fixed: { commissions: 2 },
    });
    const earned = await allCommissions(db);
    expect(earned.map((row) => [row.stripeInvoiceId, row.amount])).toEqual([
      ["in_1", 2_450n],
      ["in_2", 980n],
    ]);
  });

  it("leaves already-earned invoices alone and fetches history only for the rest", async () => {
    await referred();
    await send("invoice.paid", invoices[0] ?? {});
    const requests: string[] = [];
    const first = await reconcile(requests);
    expect(first).toMatchObject({ status: "fixed", fixed: { commissions: 1 } });
    const lookups = historyCalls(requests);
    expect(lookups.filter((r) => r.startsWith("/v1/charges"))).toHaveLength(1);
    expect(lookups.filter((r) => r.includes("invoice=in_1"))).toHaveLength(0);
    expect(lookups.filter((r) => r.includes("invoice=in_2"))).toHaveLength(1);
    expect((await allCommissions(db)).map((row) => row.amount)).toEqual([
      2_450n,
      980n,
    ]);

    const retried: string[] = [];
    const second = await reconcile(retried);
    expect(second).toMatchObject({ status: "matched", fixed: {} });
    expect(historyCalls(retried)).toHaveLength(0);
    expect(await allCommissions(db)).toHaveLength(2);
    expect(await db.select().from(ledgerEntries)).toHaveLength(2);
  });

  it("makes no payment history calls for a program without an initial rate", async () => {
    await referred({ commissionDuration: "lifetime" });
    const requests: string[] = [];
    const run = await reconcile(requests);
    expect(run).toMatchObject({ status: "fixed", fixed: { commissions: 2 } });
    expect((await allCommissions(db)).map((row) => row.amount)).toEqual([
      980n,
      980n,
    ]);
    expect(historyCalls(requests)).toHaveLength(0);
  });
});

it("repairs an older invoice snapshot without a sale id after delayed capture", async () => {
  await referred();
  const second = sale("ch_second", AT + 60);
  const manual = sale("ch_manual", AT - 60, {
    payment_intent: { id: "pi_ch_manual", capture_method: "manual" },
  });
  const b = await storeEvent(db, {
    type: "invoice.paid",
    object: paid("in_2", AT + 60, "pi_ch_second"),
  });
  await processStripeEvent(
    {
      db,
      logger,
      hashIp,
      stripeFor: async () =>
        historyStripe({ charges: [second], invoices: invoiceSales }),
    },
    b.id,
  );
  const [row] = await allCommissions(db);
  if (!row) throw new Error("Missing award");
  expect(row.amount).toBe(2450n);
  // Model a commission written before snapshots included the charge ID.
  await db
    .update(commissions)
    .set({ rule: sql`${commissions.rule} - 'saleId'` })
    .where(eq(commissions.id, row.id));
  const a = await storeEvent(db, {
    type: "charge.captured",
    object: manual,
    created: AT,
  });
  await processStripeEvent(
    {
      db,
      logger,
      hashIp,
      stripeFor: async () =>
        fakeStripe(({ path }) => ({
          status: 200,
          body: stripeList(path === "/v1/charges" ? [manual] : []),
        }))("rk_test_manual"),
    },
    a.id,
  );
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("Missing connection");
  const stripe = fakeStripe(({ path }) => {
    if (path === "/v1/charges")
      return { status: 200, body: stripeList([second, manual]) };
    if (path === "/v1/invoice_payments")
      return {
        status: 200,
        body: stripeList([
          {
            id: "ip_2",
            invoice: "in_2",
            status: "paid",
            payment: { type: "payment_intent", payment_intent: "pi_ch_second" },
          },
        ]),
      };
    return { status: 200, body: stripeList([]) };
  })("rk_test_history");
  const run = () =>
    reconcileConnection(
      { db, boss, logger, hashIp, stripeFor: async () => stripe },
      connection.id,
    );
  expect((await run())?.status).toBe("fixed");
  expect((await run())?.status).toBe("matched");
  expect(await netOf(db, row.id)).toBe(980n);
});
