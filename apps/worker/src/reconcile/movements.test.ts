import { createDb, programs, stripeConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { type FakeRequest, fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import {
  allCommissions,
  deliver,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import { addBea, seedProgram, storeEvent } from "../test/fixtures.ts";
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
const { db, close } = createDb(url);
const boss = createJobQueue(db);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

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

it.each(["won", "failed"])(
  "keeps a scan only %s outcome across late debits and retries",
  async (status) => {
    const id = await referred();
    await deliver(db, "invoice.paid", invoice({ payment_intent: "pi_1" }));
    await deliver(
      db,
      "refund.created",
      refund({ id: "re_other", amount: 1001 }),
    );
    const won = status === "won";
    const data = won
      ? { "/v1/disputes": [dispute({ amount: 4001, status })] }
      : { "/v1/refunds": [refund({ amount: 1537, status })] };
    expect((await run(id, data))?.status).toBe("matched");
    const [row] = await allCommissions(db);
    if (!row) throw new Error("Missing award");
    for (let i = 0; i < 2; i++) {
      if (won)
        await deliver(
          db,
          "charge.dispute.funds_withdrawn",
          dispute({ amount: 4001 }),
        );
      else
        await deliver(
          db,
          "refund.created",
          refund({ amount: 1537, status: "pending" }),
        );
      expect(await netOf(db, row.id)).toBe(813n);
    }
    expect((await run(id, data))?.status).toBe("matched");
    expect(await ledgerOf(db, row.id)).toHaveLength(3);
  },
);

it.each(["link", "withdrawal"])(
  "uses queued link and withdrawal with %s stored first",
  async (first) => {
    const id = await referred();
    const link = {
      type: "invoice_payment.paid",
      object: { ...invoicePayment(), invoice: { id: "in_1" } },
    };
    const debit = {
      type: "charge.dispute.funds_withdrawn",
      object: dispute({ amount: 3211 }),
    };
    for (const event of first === "link" ? [link, debit] : [debit, link])
      await storeEvent(db, event);
    await storeEvent(db, {
      type: "invoice_payment.paid",
      object: invoicePayment("in_1", "pi_2"),
    });
    await storeEvent(db, {
      type: "refund.created",
      object: refund({ payment_intent: "pi_2", amount: 787 }),
    });
    const data = { "/v1/invoices": [invoice()] };
    expect((await run(id, data))?.fixed).toEqual({
      commissions: 1,
      disputes: 1,
      refunds: 1,
    });
    const [row] = await allCommissions(db);
    expect(await netOf(db, row?.id ?? "")).toBe(314n);
    expect((await run(id, data))?.status).toBe("matched");
    await deliver(db, link.type, link.object);
    await deliver(db, debit.type, debit.object);
    expect(await ledgerOf(db, row?.id ?? "")).toHaveLength(3);
  },
);

it.each(["invoice", "charge"])(
  "checks an existing %s for queued withdrawals without fresh rate history",
  async (kind) => {
    const id = await referred();
    const data =
      kind === "invoice"
        ? { "/v1/invoices": [invoice({ payment_intent: "pi_1" })] }
        : { "/v1/charges": [chargebeeCharge()] };
    expect((await run(id, data))?.status).toBe("fixed");
    const [row] = await allCommissions(db);
    if (!row) throw new Error("Missing award");
    await db
      .update(programs)
      .set({
        commissionDuration: "lifetime",
        commissionInitialBasisPoints: 4000,
        commissionInitialPayments: 2,
      })
      .where(eq(programs.id, row.programId));
    await storeEvent(db, {
      type: "charge.dispute.funds_withdrawn",
      object: dispute({
        payment_intent: kind === "invoice" ? "pi_1" : "pi_cb",
        amount: 1234,
      }),
    });
    expect((await run(id, data))?.fixed).toEqual({ disputes: 1 });
    expect(await netOf(db, row.id)).toBe(kind === "invoice" ? 774n : 1733n);
    expect((await run(id, data))?.status).toBe("matched");
  },
);

it("leaves an unprocessed withdrawal with the workspace connected at receipt", async () => {
  const prior = await seedProgram(db);
  await storeEvent(db, {
    type: "charge.dispute.funds_withdrawn",
    object: dispute(),
  });
  await db
    .update(stripeConnections)
    .set({
      status: "revoked",
      revokedAt: new Date(),
      revocationReason: "disconnected",
      apiKeyCiphertext: null,
    })
    .where(eq(stripeConnections.workspaceId, prior.workspaceId));
  const next = await seedProgram(db);
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(next.click.id),
  );
  const [connection] = await db
    .select()
    .from(stripeConnections)
    .where(eq(stripeConnections.workspaceId, next.workspaceId));
  if (!connection) throw new Error("Missing connection");
  const data = { "/v1/invoices": [invoice({ payment_intent: "pi_1" })] };
  expect((await run(connection.id, data))?.fixed).toEqual({ commissions: 1 });
  const [row] = await allCommissions(db);
  expect(await netOf(db, row?.id ?? "")).toBe(980n);
});

it("replays pending withdrawals when an earlier checkout moves a repaired invoice", async () => {
  const seeded = await seedProgram(db, {
    program: { commissionDuration: "lifetime" },
  });
  await addBea(db, seeded);
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("Missing connection");
  const at = 1790000000;
  const checkout = (code: string, created: number) =>
    deliver(db, "checkout.session.completed", {
      ...subscriptionCheckout(code),
      id: `cs_${code}`,
      mode: "payment",
      invoice: null,
      payment_intent: `pi_${code}`,
      created,
    });
  await checkout("bea", at + 30);
  const data = {
    "/v1/invoices": [invoice({ status_transitions: { paid_at: at + 86400 } })],
  };
  expect((await run(connection.id, data))?.fixed).toEqual({ commissions: 1 });
  await storeEvent(db, {
    type: "invoice_payment.paid",
    object: invoicePayment(),
  });
  await storeEvent(db, {
    type: "charge.dispute.funds_withdrawn",
    object: dispute(),
  });
  await checkout("ada", at);
  const rows = (await allCommissions(db)).filter(
    (r) => r.stripeInvoiceId === "in_1",
  );
  expect(rows.find((r) => !r.reassignedAt)?.affiliateId).toBe(
    seeded.affiliate.id,
  );
  for (const row of rows) expect(await netOf(db, row.id)).toBe(0n);
  expect((await run(connection.id, data))?.status).toBe("matched");
});
