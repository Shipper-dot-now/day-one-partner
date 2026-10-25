import { createDb, ledgerEntries, stripeConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createBoss, declareQueues, type PgBoss } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, hashIp } from "../test/commission-harness.ts";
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
let boss: PgBoss;

beforeAll(async () => {
  boss = createBoss(url, "producer");
  await boss.start();
  await declareQueues(boss);
});
beforeEach(() => resetDatabase(url));
afterAll(async () => {
  await boss.stop({ graceful: false, close: true });
  await close();
});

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
      const ids =
        invoiceSales[query.get("invoice") as keyof typeof invoiceSales] ?? [];
      return {
        status: 200,
        body: stripeList(
          ids.map((charge) => ({
            id: `ip_${charge}`,
            status: "paid",
            payment: { type: "payment_intent", payment_intent: `pi_${charge}` },
          })),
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

const historyCalls = (requests: string[]) =>
  requests.filter(
    (request) =>
      request.startsWith("/v1/charges") ||
      request.startsWith("/v1/invoice_payments"),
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
