import { type BillingMonth, monthBounds } from "@dop/core";
import { type Executor, providerEvents, type RevenueByCurrency } from "@dop/db";
import {
  readPaddleAdjustment,
  readPaddlePayment,
  readPolarDispute,
  readPolarPayment,
  readPolarRefund,
} from "@dop/providers";
import { and, asc, eq, gte, inArray, isNotNull, lt } from "drizzle-orm";
import { z } from "zod";
import { chargebacksIn } from "../provider-events/chargebacks.ts";
import { POLAR_DISPUTE_EVENT } from "../provider-events/polar.ts";

const DAY = 86_400_000;
const PAYMENTS = ["transaction.completed", "order.paid"];
export const TAKE_BACKS = [
  "adjustment.created",
  "adjustment.updated",
  "refund.created",
  "refund.updated",
  POLAR_DISPUTE_EVENT,
];

const Envelope = z.object({
  occurred_at: z.string().optional(),
  timestamp: z.string().optional(),
  data: z.unknown(),
});

type Money = { currency: string; amount: bigint };

/** What one stored payment event paid, tax included, keyed by payment. */
function paymentOf(provider: string, data: unknown) {
  if (provider === "paddle") {
    const p = readPaddlePayment(data);
    return p && { key: p.transactionId, paidAt: p.paidAt, money: moneyOf(p) };
  }
  const p = readPolarPayment(data);
  return p && { key: p.orderId, paidAt: p.paidAt, money: moneyOf(p) };
}

const moneyOf = (p: { currency: string; paid: bigint }): Money => ({
  currency: p.currency,
  amount: p.paid,
});

/** Use the same sale and adjustment dates when checking resumed months. */
export function providerRevenueTime(row: {
  provider: string;
  type: string;
  payload: unknown;
}) {
  const event = Envelope.safeParse(row.payload).data;
  if (!event) return null;
  if (PAYMENTS.includes(row.type))
    return paymentOf(row.provider, event.data)?.paidAt;
  const at = event.occurred_at ?? event.timestamp;
  return at && TAKE_BACKS.includes(row.type) ? new Date(at) : null;
}

/**
 * What one stored refund or dispute event took back (negative) or gave
 * back, keyed by the refund, dispute or adjustment; its latest state wins.
 */
function polarTakeBack(type: string, data: unknown) {
  const t =
    type === POLAR_DISPUTE_EVENT
      ? readPolarDispute(data)
      : readPolarRefund(data);
  if (!t) return null;
  return {
    key: t.objectId,
    currency: t.currency,
    amount: t.move === "take" ? -t.amount : 0n,
  };
}

/**
 * Paddle and Polar customers' payments in the month, tax included, less
 * refunds and lost disputes: the same measure totalRevenue makes of
 * Stripe's. Each payment counts once however many events name it.
 */
export async function providerRevenue(
  db: Executor,
  input: { workspaceId: string; livemode: boolean; month: BillingMonth },
): Promise<RevenueByCurrency> {
  const { start, end } = monthBounds(input.month);
  const rows = await db
    .select({
      id: providerEvents.id,
      account: providerEvents.providerAccountId,
      provider: providerEvents.provider,
      type: providerEvents.type,
      payload: providerEvents.payload,
    })
    .from(providerEvents)
    .where(
      and(
        inArray(providerEvents.provider, ["paddle", "polar"]),
        eq(providerEvents.workspaceId, input.workspaceId),
        eq(providerEvents.livemode, input.livemode),
        // Processed: an account's events after it was disconnected count
        // for nobody.
        isNotNull(providerEvents.processedAt),
        inArray(providerEvents.type, [...PAYMENTS, ...TAKE_BACKS]),
        gte(providerEvents.receivedAt, new Date(start.getTime() - 3 * DAY)),
        lt(providerEvents.receivedAt, new Date(end.getTime() + 40 * DAY)),
      ),
    )
    .orderBy(asc(providerEvents.receivedAt), asc(providerEvents.id));
  const inMonth = (date: Date) => date >= start && date < end;
  const paid = new Map<string, Money>();
  const back = new Map<string, Money>();
  const disputes = new Map<string, typeof rows>();
  for (const row of rows) {
    const event = Envelope.parse(row.payload);
    if (PAYMENTS.includes(row.type)) {
      const payment = paymentOf(row.provider, event.data);
      if (payment && inMonth(payment.paidAt))
        paid.set(payment.key, payment.money);
      continue;
    }
    const at = new Date(event.occurred_at ?? event.timestamp ?? 0);
    if (!inMonth(at)) continue;
    collectChange(row, event.data, back, disputes);
  }
  return sumRevenue(paid, back, disputes);
}

type RevenueEvent = {
  id: string;
  type: string;
  account: string | null;
  provider: string;
  payload: unknown;
};
function collectChange(
  row: RevenueEvent,
  data: unknown,
  back: Map<string, Money>,
  disputes: Map<string, RevenueEvent[]>,
) {
  if (row.provider === "paddle") {
    const adjustment = readPaddleAdjustment(data);
    if (!adjustment) return;
    const key = `${row.account}:${adjustment.transactionId}`;
    if (adjustment.kind === "refund")
      back.set(`refund:${key}:${adjustment.adjustmentId}`, {
        currency: adjustment.currency,
        amount: -adjustment.amount,
      });
    else {
      const group = disputes.get(key) ?? [];
      group.push(row);
      disputes.set(key, group);
    }
  } else {
    const change = polarTakeBack(row.type, data);
    if (change) back.set(`polar:${row.account}:${change.key}`, change);
  }
}

function sumRevenue(
  paid: Map<string, Money>,
  back: Map<string, Money>,
  disputes: Map<string, RevenueEvent[]>,
) {
  for (const [key, events] of disputes)
    for (const dispute of chargebacksIn(events))
      back.set(`dispute:${key}:${dispute.objectId}`, {
        currency: dispute.currency,
        amount: -dispute.withdrawn,
      });
  const totals: RevenueByCurrency = new Map();
  for (const { currency, amount } of [...paid.values(), ...back.values()]) {
    totals.set(currency, (totals.get(currency) ?? 0n) + amount);
  }
  return totals;
}
