import { type BillingMonth, monthBounds } from "@dop/core";
import { type Executor, providerEvents, type RevenueByCurrency } from "@dop/db";
import {
  readCapturedCharge,
  readMoneyTakenBack,
  readOneOffCheckout,
  readPaidInvoice,
} from "@dop/stripe";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { providerRevenue } from "./provider-revenue.ts";

const DAY = 86_400_000;
/** Every payment, whatever billed it; see totalRevenue. */
const CHARGES = ["charge.succeeded", "charge.captured"];
/** Payments from Stripe's own invoices and Checkout, for older months. */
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
 * The workspace's gross revenue for the month: everything its customers
 * paid, tax included, from the Stripe events we stored (referred or not)
 * and its Paddle and Polar ones (see providerRevenue),
 * minus refunds and money lost to disputes. Each payment counts once
 * however many events name it.
 *
 * Payments are counted from charges, so a company billing through a tool
 * such as Chargebee, which charges through Stripe without Stripe invoices,
 * is counted too. Before we stored charges, only paid invoices and
 * Checkout payments were stored: a window with no charges counts those
 * instead. Never both, so nothing counts twice; a month that straddles the
 * switch can only be undercounted.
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
        inArray(providerEvents.type, [...CHARGES, ...PAYMENTS, ...TAKEN_BACK]),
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

  const fromCharges = events.some((event) => CHARGES.includes(event.type));
  const paid = new Map<string, { currency: string; amount: bigint }>();
  for (const event of events) {
    const counted = fromCharges ? CHARGES : PAYMENTS;
    if (!counted.includes(event.type)) continue;
    const payment = paymentOf(event);
    if (payment && inMonth(payment.paidAt)) paid.set(payment.key, payment);
  }
  for (const { currency, amount } of paid.values()) add(currency, amount);

  for (const [, { currency, amount }] of takenBack(events, inMonth)) {
    add(currency, -amount);
  }
  for (const [currency, amount] of await providerRevenue(db, input)) {
    add(currency, amount);
  }
  // Refunds can't take a month below nothing.
  for (const [currency, amount] of totals) {
    if (amount < 0n) totals.set(currency, 0n);
  }
  return totals;
}

/** What one payment event paid, tax included; null if it paid nothing. */
function paymentOf(event: StoredEvent) {
  if (CHARGES.includes(event.type)) {
    const charge = readCapturedCharge(event.object);
    if (!charge) return null;
    return {
      key: `charge:${charge.chargeId}`,
      paidAt: charge.paidAt,
      currency: charge.currency,
      amount: charge.amount,
    };
  }
  if (event.type === "invoice.paid") {
    const invoice = readPaidInvoice(event.object);
    if (!invoice) return null;
    return {
      key: `invoice:${invoice.invoiceId}`,
      paidAt: invoice.paidAt,
      currency: invoice.currency,
      amount: invoice.paid,
    };
  }
  const checkout = readOneOffCheckout(event.object);
  if (!checkout) return null;
  return {
    key: `payment:${checkout.paymentIntentId}`,
    paidAt: checkout.paidAt,
    currency: checkout.currency,
    amount: checkout.paid,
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
