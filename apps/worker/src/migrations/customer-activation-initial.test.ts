import {
  commissions,
  createDb,
  importedCustomers,
  programs,
  providerEvents,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { activateCustomer } from "@dop/migrations/customer-activation";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import {
  deliver,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import { prepareCustomer } from "../test/customer-migration.ts";
import { ACCOUNT, storeEvent } from "../test/fixtures.ts";
import { sale } from "../test/initial-rate-fixtures.ts";
import {
  chargebeeCharge,
  dispute,
  invoicePayment,
  refund,
  renewal,
} from "../test/stripe-objects.ts";
import { processCustomerActivation } from "./customer-activation.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
const boss = createJobQueue(db);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

// Two renewals after the 2026-01-01 cutover, each paid by its own card charge.
const first = { ...renewal("in_first", 1), livemode: false };
const second = { ...renewal("in_second", 2), livemode: false };
function stripe(calls: string[], withDispute: boolean, late?: string) {
  const client = fakeStripe(({ path, query }) => {
    calls.push(path);
    if (withDispute && path === "/v1/disputes")
      return {
        status: 200,
        body: stripeList([
          dispute({
            payment_intent: "pi_ch_first",
            ...(late && { status: late, amount: 3113 }),
          }),
        ]),
      };
    if (path === "/v1/invoices")
      return { status: 200, body: stripeList([first, second]) };
    if (path === "/v1/charges")
      return {
        status: 200,
        body: stripeList([
          sale("ch_first", first.created),
          sale("ch_second", second.created),
        ]),
      };
    if (path === "/v1/invoice_payments") return paymentList(query, late);
    return { status: 200, body: stripeList([]) };
  })("rk_test_catchup");
  return {
    db,
    boss,
    logger: createLogger("test", "silent"),
    hashIp,
    stripeFor: () => Promise.resolve(client),
  };
}
async function storeCapture(withCapture: true | "failed") {
  await deliver(
    db,
    "charge.succeeded",
    chargebeeCharge({ created: first.created - 300, amount_captured: 4505 }),
  );
  if (withCapture === "failed") {
    // Activation pages by event ID. The terminal state is read first.
    for (const [suffix, status] of [
      ["1", "failed"],
      ["2", "pending"],
    ] as const) {
      await db.insert(providerEvents).values({
        id: `00000000-0000-4000-8000-00000000000${suffix}`,
        provider: "stripe",
        providerEventId: `evt_refund_${suffix}`,
        providerAccountId: ACCOUNT,
        livemode: false,
        type: status === "failed" ? "refund.failed" : "refund.created",
        payload: {
          data: {
            object: refund({ payment_intent: "pi_cb", amount: 1000, status }),
          },
        },
      });
    }
  } else
    await deliver(
      db,
      "refund.created",
      refund({ payment_intent: "pi_cb", amount: 1000 }),
    );
}

async function activate(
  initialRate: boolean,
  withCapture: boolean | "failed" = false,
  movements: string[] = [],
  late?: string,
) {
  const ctx = await prepareCustomer(db);
  if (withCapture) await storeCapture(withCapture);
  if (initialRate)
    await db
      .update(programs)
      .set({
        commissionInitialBasisPoints: 5_000,
        commissionInitialPayments: 1,
      })
      .where(eq(programs.id, ctx.program.id));
  const calls: string[] = [];
  const worker = stripe(calls, movements.length > 0 || Boolean(late), late);
  await activateCustomer(worker, {
    workspaceId: ctx.workspaceId,
    customerId: ctx.customer.id,
    userId: ctx.userId,
    revision: 0,
  });
  if (movements.includes("funds_withdrawn")) {
    await storeEvent(db, {
      type: "invoice.paid",
      object: { ...renewal("in_embedded", 3), payment_intent: "pi_embedded" },
    });
    await storeEvent(db, {
      type: "charge.dispute.funds_withdrawn",
      object: dispute({
        id: "dp_embedded",
        payment_intent: "pi_embedded",
        amount: 2940,
      }),
    });
  }
  const open = dispute({
    payment_intent: "pi_ch_first",
    ...(late && { amount: 3113 }),
  });
  for (const type of movements) {
    await storeEvent(db, { type: `charge.dispute.${type}`, object: open });
  }
  let linked = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    const [row] = await db
      .select()
      .from(importedCustomers)
      .where(eq(importedCustomers.id, ctx.customer.id));
    if (row?.activationStatus !== "queued") break;
    if (
      late &&
      !linked &&
      calls.includes("/v1/disputes") &&
      row.catchupPhase === "events"
    ) {
      linked = true;
      await storeEvent(db, {
        type: "invoice_payment.paid",
        object: invoicePayment("in_first", "pi_ch_first"),
      });
    }
    await processCustomerActivation(
      worker,
      { customerId: ctx.customer.id, step: row.catchupStep },
      new AbortController().signal,
    );
  }
  const [row] = await db
    .select()
    .from(importedCustomers)
    .where(eq(importedCustomers.id, ctx.customer.id));
  const earned = await db
    .select()
    .from(commissions)
    .orderBy(commissions.paidAt);
  return { row, earned, calls };
}

it("catches up a stepped program at the initial rate, then the recurring rate", async () => {
  const { row, earned, calls } = await activate(true);
  expect(row?.activationStatus).toBe("active");
  expect(earned.map((c) => [c.stripeInvoiceId, c.amount])).toEqual([
    ["in_first", 2_450n],
    ["in_second", 980n],
  ]);
  expect(calls).toContain("/v1/charges");
});

it("makes no sale-history calls for a flat-rate program", async () => {
  const { row, earned, calls } = await activate(false);
  expect(row?.activationStatus).toBe("active");
  expect(earned.map((c) => c.amount)).toEqual([980n, 980n]);
  expect(calls).not.toContain("/v1/charges");
});

it("includes a stored standalone capture and partial refund before the imported customer's renewals", async () => {
  const { row, earned } = await activate(false, true);
  expect(row?.activationStatus).toBe("active");
  expect(earned.map((c) => c.amount)).toEqual([901n, 980n, 980n]);
  expect(await netOf(db, earned[0]?.id ?? "")).toBe(701n);
});

it("keeps a failed partial refund from reducing an imported capture when failure sorts first", async () => {
  const { row, earned } = await activate(false, "failed");
  expect(row?.activationStatus).toBe("active");
  expect(await netOf(db, earned[0]?.id ?? "")).toBe(901n);
});

it.each([
  { moves: ["funds_withdrawn", "funds_withdrawn"], net: 0n },
  { moves: ["funds_reinstated", "funds_withdrawn"], net: 980n },
  { moves: ["funds_withdrawn", "funds_reinstated"], net: 980n },
  { moves: ["created"], net: 980n },
])(
  "settles an open dispute from $moves before clearing activation holds",
  async ({ moves, net }) => {
    const { row, earned } = await activate(false, false, moves);
    expect(row?.activationStatus).toBe("active");
    expect(earned[0]?.review).toBe("clear");
    expect(await netOf(db, earned[0]?.id ?? "")).toBe(net);
    expect(await netOf(db, earned[1]?.id ?? "")).toBe(980n);
    if (moves.includes("funds_withdrawn"))
      expect(await netOf(db, earned[2]?.id ?? "")).toBe(490n);
    const entries = await ledgerOf(db, earned[0]?.id ?? "");
    expect(entries.filter((entry) => entry.kind === "dispute")).toHaveLength(
      moves.includes("funds_withdrawn") ? 1 : 0,
    );
  },
);

it.each(["won", "lost"])(
  "checks a listed %s dispute when the payment link arrives on the final pass",
  async (status) => {
    const { row, earned } = await activate(
      false,
      false,
      status === "won" ? ["funds_withdrawn"] : [],
      status,
    );
    expect(row?.activationStatus).toBe("active");
    expect(earned[0]?.review).toBe("clear");
    expect(await netOf(db, earned[0]?.id ?? "")).toBe(
      status === "won" ? 980n : 461n,
    );
    expect(await netOf(db, earned[1]?.id ?? "")).toBe(980n);
  },
);

function paymentList(query: URLSearchParams, late?: string) {
  if (
    (late && query.get("invoice") === "in_first") ||
    query.get("payment[payment_intent]") === "pi_cb"
  )
    return { status: 200, body: stripeList([]) };
  const charge = query.get("invoice") === "in_first" ? "ch_first" : "ch_second";
  return {
    status: 200,
    body: stripeList([
      {
        id: `ip_${charge}`,
        invoice: query.get("invoice"),
        status: "paid",
        payment: { type: "payment_intent", payment_intent: `pi_${charge}` },
      },
    ]),
  };
}
