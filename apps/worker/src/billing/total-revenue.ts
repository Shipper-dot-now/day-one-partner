import { type BillingMonth, monthBounds } from "@dop/core";
import { type Executor, providerEvents, type RevenueByCurrency } from "@dop/db";
import {
  readCapturedCharge,
  readOneOffCheckout,
  readPaidInvoice,
} from "@dop/stripe";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { stripeMovement } from "../commissions/stripe-take-back.ts";
import { reinstate } from "../commissions/take-back.ts";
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
export const TAKEN_BACK = [
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.closed",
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

/** How far back a late event can affect a monthly usage check. */
export function stripeRevenueTime(type: string, payload: unknown) {
  const event = Envelope.safeParse(payload).data;
  if (!event) return null;
  const created = new Date(event.created * 1000);
  if (TAKEN_BACK.includes(type)) return created;
  if (!CHARGES.includes(type) && !PAYMENTS.includes(type)) return null;
  const payment = paymentOf({ type, created, object: event.data.object });
  return payment?.paidAt ?? created;
}

/** What one payment event paid, tax included; null if it paid nothing. */
function paymentOf(event: StoredEvent) {
  if (CHARGES.includes(event.type)) {
    const charge = readCapturedCharge(event.object);
    if (!charge) return null;
    return {
      key: `charge:${charge.chargeId}`,
      paidAt: event.type === "charge.captured" ? event.created : charge.paidAt,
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
  const checkout = readOneOffCheckout(event.object, event.created);
  if (!checkout) return null;
  return {
    key: `payment:${checkout.paymentIntentId}`,
    paidAt: checkout.paidAt,
    currency: checkout.currency,
    amount: checkout.paid,
  };
}

/** A terminal outcome wins even when both events have the same second
 * or a stale withdrawal is received after a win. */
function takenBack(
  events: StoredEvent[],
  inMonth: (date: Date) => boolean,
): Map<string, { currency: string; amount: bigint }> {
  const result = new Map<string, { currency: string; amount: bigint }>();
  const restored = new Set<string>();
  for (const event of events) {
    if (!TAKEN_BACK.includes(event.type) || !inMonth(event.created)) continue;
    const move = stripeMovement(
      event.type.startsWith("refund.") ? "refund" : "dispute",
      event.object,
      event.type,
    );
    if (!move) continue;
    const key = `${move.kind}:${move.object.id}`;
    if (move.action === reinstate) {
      restored.add(key);
      result.delete(key);
    } else if (!restored.has(key)) result.set(key, move.object);
  }
  return result;
}
