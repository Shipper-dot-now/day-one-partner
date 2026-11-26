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
import { POLAR_DISPUTE_EVENT } from "../provider-events/polar.ts";

const DAY = 86_400_000;
const PAYMENTS = ["transaction.completed", "order.paid"];
const TAKE_BACKS = [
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

/**
 * What one stored refund or dispute event took back (negative) or gave
 * back, keyed by the refund, dispute or adjustment; its latest state wins.
 */
function takeBackOf(provider: string, type: string, data: unknown) {
  if (provider === "paddle") {
    const a = readPaddleAdjustment(data);
    // A reversal is counted through its chargeback, which Paddle marks
    // reversed: counting both would add the money back twice.
    if (!a || a.move === "reverse_dispute") return null;
    return {
      key: a.adjustmentId,
      currency: a.currency,
      amount: a.move === "take" ? -a.amount : 0n,
    };
  }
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
  for (const row of rows) {
    const event = Envelope.parse(row.payload);
    if (PAYMENTS.includes(row.type)) {
      const payment = paymentOf(row.provider, event.data);
      if (payment && inMonth(payment.paidAt))
        paid.set(payment.key, payment.money);
      continue;
    }
    const at = new Date(event.occurred_at ?? event.timestamp ?? 0);
    const change = inMonth(at)
      ? takeBackOf(row.provider, row.type, event.data)
      : null;
    if (change) back.set(change.key, change);
  }
  const totals: RevenueByCurrency = new Map();
  for (const { currency, amount } of [...paid.values(), ...back.values()]) {
    totals.set(currency, (totals.get(currency) ?? 0n) + amount);
  }
  return totals;
}
