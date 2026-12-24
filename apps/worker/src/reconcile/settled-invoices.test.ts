import { createDb, ledgerEntries, stripeConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, hashIp, netOf } from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import {
  historyStripe,
  sale,
  seedDuplicateIntro,
} from "../test/initial-rate-fixtures.ts";
import {
  invoice,
  invoicePayment,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";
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

beforeEach(async () => {
  await resetDatabase(url);
  const seeded = await seedProgram(db, { program: initialRule });
  const event = await storeEvent(db, {
    type: "checkout.session.completed",
    object: subscriptionCheckout(seeded.click.id),
  });
  await processStripeEvent(
    {
      db,
      logger,
      hashIp,
      stripeFor: async () => historyStripe({ charges: [] }),
    },
    event.id,
  );
});
afterAll(close);
const manual = sale("ch_first", AT, {
  invoice: "in_1",
  payment_intent: { id: "pi_ch_first", capture_method: "manual" },
});
const second = sale("ch_second", AT + 60);
const first = sale("ch_previous", AT - 60);
type Charge = ReturnType<typeof sale>;

async function earn(
  id: string,
  charge: Charge,
  time: number,
  charges: Charge[],
) {
  const event = await storeEvent(db, {
    type: "invoice.paid",
    object: invoice({
      id,
      payment_intent: charge.payment_intent.id,
      status_transitions: { paid_at: time },
    }),
  });
  await processStripeEvent(
    {
      db,
      logger,
      hashIp,
      stripeFor: async () =>
        historyStripe({ charges, invoices: { [id]: [charge.id] } }),
    },
    event.id,
  );
}

async function run(charges: Charge[], missed = false) {
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("Missing connection");
  const data: Record<string, unknown[]> = {
    "/v1/charges": charges,
    "/v1/invoices": missed
      ? [
          invoice({
            id: "in_2",
            payment_intent: "pi_ch_second",
            status_transitions: { paid_at: AT + 60 },
          }),
        ]
      : [],
    "/v1/invoice_payments": missed
      ? [invoicePayment("in_2", "pi_ch_second")]
      : [],
  };
  const stripe = fakeStripe(({ path }) => ({
    status: 200,
    body: stripeList(data[path] ?? []),
  }))("rk_test_history");
  return reconcileConnection(
    {
      db,
      boss: createJobQueue(db),
      logger,
      hashIp,
      stripeFor: async () => stripe,
    },
    connection.id,
  );
}

it("corrects two introductory invoice awards after manual capture becomes visible", async () => {
  await storeEvent(db, {
    type: "charge.captured",
    object: manual,
    created: AT + 120,
  });
  await earn("in_2", second, AT + 60, [second]);
  await seedDuplicateIntro(db, {
    id: manual.id,
    invoice: "in_1",
    paidAt: AT + 120,
    paid: 5880n,
    base: 4900n,
    amount: 2450n,
  });
  const rows = await allCommissions(db);
  expect(rows.map((r) => r.amount)).toEqual([2450n, 2450n]);
  expect((await run([second, manual]))?.status).toBe("fixed");
  for (const row of rows)
    expect(await netOf(db, row.id)).toBe(
      row.stripeInvoiceId === "in_1" ? 980n : 2450n,
    );
  expect((await run([second, manual]))?.status).toBe("matched");
});

it("does not promote a settled renewal when history omits a known earlier sale", async () => {
  await storeEvent(db, {
    type: "charge.captured",
    object: manual,
    created: AT + 120,
  });
  const all = [first, second, manual];
  await earn("in_previous", first, AT - 60, all);
  await earn("in_2", second, AT + 60, all);
  await earn("in_1", manual, AT + 120, all);
  const rows = await allCommissions(db);
  expect(rows.map((r) => r.amount)).toEqual([2450n, 980n, 980n]);
  const result = await run([second, manual]);
  expect(await db.select().from(ledgerEntries)).toHaveLength(3);
  expect(result?.status).toBe("failed");
  expect((await run(all))?.status).toBe("matched");
});

it("defers a missing renewal until the history includes the first paid invoice", async () => {
  await earn("in_previous", first, AT - 60, [first]);
  const renewal = { ...second, invoice: "in_2" };
  const incomplete = await run([renewal], true);
  expect(await allCommissions(db)).toHaveLength(1);
  expect(incomplete?.status).toBe("failed");
  const all = [{ ...first, invoice: "in_previous" }, renewal];
  expect((await run(all, true))?.status).toBe("fixed");
  expect((await run(all, true))?.status).toBe("matched");
  expect((await allCommissions(db)).map((r) => r.amount)).toEqual([
    2450n,
    980n,
  ]);
});

it("keeps a second webhook retryable when its snapshot omits the first sale", async () => {
  await earn("in_previous", first, AT - 60, [first]);
  const event = await storeEvent(db, {
    type: "invoice.paid",
    object: invoice({
      id: "in_2",
      payment_intent: "pi_ch_second",
      status_transitions: { paid_at: AT + 60 },
    }),
  });
  const process = (charges: Charge[]) =>
    processStripeEvent(
      {
        db,
        logger,
        hashIp,
        stripeFor: async () =>
          historyStripe({ charges, invoices: { in_2: [second.id] } }),
      },
      event.id,
    );
  await expect(process([second])).rejects.toThrow(
    "Payment history omits a settled award",
  );
  expect(await db.select().from(ledgerEntries)).toHaveLength(1);
  expect(await process([first, second])).toBe("processed");
  expect(await process([first, second])).toBe("already_processed");
  expect((await allCommissions(db)).map((r) => r.amount)).toEqual([
    2450n,
    980n,
  ]);
});
