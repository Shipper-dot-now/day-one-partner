import {
  type BillingMonth,
  commissionableAmount,
  money,
  monthBounds,
} from "@dop/core";
import { type Executor, providerEvents } from "@dop/db";
import {
  readMoneyTakenBack,
  readOneOffCheckout,
  readPaidInvoice,
} from "@dop/stripe";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import type { RevenueByCurrency } from "./affiliate-revenue.ts";

const DAY = 86_400_000;
const PAYMENTS = [
  "invoice.paid",
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
];
const TAKEN_BACK = [
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated",
];

/** The parts of a stored event every version has. */
const Envelope = z.object({
  created: z.number().int(),
  data: z.object({ object: z.unknown() }),
});

type StoredEvent = {
  type: string;
  created: Date;
  object: unknown;
};

/**
 * Everything the workspace's customers paid in the month, before tax, from
 * the Stripe events we stored (referred or not), minus refunds and money
 * lost to disputes. Each payment counts once however many events name it.
 */
export async function totalRevenue(
  db: Executor,
  input: { workspaceId: string; livemode: boolean; month: BillingMonth },
): Promise<RevenueByCurrency> {
  const { start, end } = monthBounds(input.month);
  const rows = await db
    .select({ type: providerEvents.type, payload: providerEvents.payload })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.provider, "stripe"),
        eq(providerEvents.workspaceId, input.workspaceId),
        eq(providerEvents.livemode, input.livemode),
        inArray(providerEvents.type, [...PAYMENTS, ...TAKEN_BACK]),
        // Late arrivals (recovered events) still land within a few weeks.
        gte(providerEvents.receivedAt, new Date(start.getTime() - 3 * DAY)),
        lt(providerEvents.receivedAt, new Date(end.getTime() + 40 * DAY)),
      ),
    );
  const events = rows.map(({ type, payload }) => {
    const event = Envelope.parse(payload);
    return {
      type,
      created: new Date(event.created * 1000),
      object: event.data.object,
    };
  });
  const totals: RevenueByCurrency = new Map();
  const add = (currency: string, amount: bigint) =>
    totals.set(currency, (totals.get(currency) ?? 0n) + amount);
  const inMonth = (date: Date) => date >= start && date < end;

  const paid = new Map<string, { currency: string; amount: bigint }>();
  for (const event of events) {
    if (!PAYMENTS.includes(event.type)) continue;
    const payment = paymentOf(event);
    if (payment && inMonth(payment.paidAt)) paid.set(payment.key, payment);
  }
  for (const { currency, amount } of paid.values()) add(currency, amount);

  for (const [, { currency, amount }] of takenBack(events, inMonth)) {
    add(currency, -amount);
  }
  // Refunds can't take a month below nothing.
  for (const [currency, amount] of totals) {
    if (amount < 0n) totals.set(currency, 0n);
  }
  return totals;
}

function paymentOf(event: StoredEvent) {
  if (event.type === "invoice.paid") {
    const invoice = readPaidInvoice(event.object);
    if (!invoice) return null;
    return {
      key: `invoice:${invoice.invoiceId}`,
      paidAt: invoice.paidAt,
      currency: invoice.currency,
      amount: commissionableAmount({
        paid: money(invoice.paid, invoice.currency),
        total: invoice.total,
        totalExcludingTax: invoice.totalExcludingTax,
      }).amount,
    };
  }
  const checkout = readOneOffCheckout(event.object);
  if (!checkout) return null;
  return {
    key: `payment:${checkout.paymentIntentId}`,
    paidAt: checkout.paidAt,
    currency: checkout.currency,
    amount: commissionableAmount({
      paid: money(checkout.paid, checkout.currency),
      total: checkout.total,
      totalExcludingTax: checkout.totalExcludingTax,
    }).amount,
  };
}

/**
 * What each refund or dispute finally took back, from its latest event in
 * the month: failed or cancelled refunds and won disputes take nothing.
 */
function takenBack(
  events: StoredEvent[],
  inMonth: (date: Date) => boolean,
): Map<string, { currency: string; amount: bigint }> {
  const latest = new Map<string, StoredEvent>();
  for (const event of events) {
    if (!TAKEN_BACK.includes(event.type) || !inMonth(event.created)) continue;
    const { id } = readMoneyTakenBack(event.object);
    const seen = latest.get(id);
    if (!seen || seen.created <= event.created) latest.set(id, event);
  }
  const result = new Map<string, { currency: string; amount: bigint }>();
  for (const [id, event] of latest) {
    const back = readMoneyTakenBack(event.object);
    const kept =
      event.type === "refund.failed" ||
      event.type === "charge.dispute.funds_reinstated" ||
      ["failed", "canceled", "won"].includes(back.status);
    if (!kept) result.set(id, { currency: back.currency, amount: back.amount });
  }
  return result;
}
