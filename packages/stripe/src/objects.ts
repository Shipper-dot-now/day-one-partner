import { z } from "zod";

// Readers for the Stripe objects commissions depend on. Webhook events use
// our pinned API version, but events fetched with a restricted key (and old
// stored payloads) use the account's own version, so each reader accepts
// both shapes and reads only fields that mean the same thing in every
// version. Amounts stay in minor units; currencies become uppercase.

const amount = z.number().int();
const toDate = (seconds: number) => new Date(seconds * 1000);

/** An expandable field: an id, or the object itself. */
const ref = z
  .union([z.string(), z.object({ id: z.string() })])
  .nullish()
  .transform((value) =>
    typeof value === "string" ? value : (value?.id ?? null),
  );

export type PaidInvoice = {
  invoiceId: string;
  customerId: string | null;
  customerEmail: string | null;
  currency: string;
  /** What the customer paid, tax included. */
  paid: bigint;
  total: bigint;
  totalExcludingTax: bigint;
  paidAt: Date;
  /** Only in older versions; newer ones link payments via invoice payments. */
  paymentIntentId: string | null;
};

const Invoice = z.object({
  id: z.string(),
  status: z.string().nullish(),
  customer: ref,
  customer_email: z.string().nullish(),
  currency: z.string(),
  amount_paid: amount,
  total: amount,
  total_excluding_tax: amount.nullish(),
  tax: amount.nullish(),
  created: amount,
  status_transitions: z.object({ paid_at: amount.nullish() }).nullish(),
  payment_intent: ref,
});

/** A paid invoice's facts, or null when the invoice isn't paid. */
export function readPaidInvoice(object: unknown): PaidInvoice | null {
  const invoice = Invoice.parse(object);
  if (invoice.status && invoice.status !== "paid") return null;
  return {
    invoiceId: invoice.id,
    customerId: invoice.customer,
    customerEmail: invoice.customer_email ?? null,
    currency: invoice.currency.toUpperCase(),
    paid: BigInt(invoice.amount_paid),
    total: BigInt(invoice.total),
    totalExcludingTax: BigInt(
      invoice.total_excluding_tax ?? invoice.total - (invoice.tax ?? 0),
    ),
    paidAt: toDate(invoice.status_transitions?.paid_at ?? invoice.created),
    paymentIntentId: invoice.payment_intent,
  };
}

export type OneOffPayment = {
  paymentIntentId: string;
  customerId: string | null;
  customerEmail: string | null;
  currency: string;
  paid: bigint;
  total: bigint;
  totalExcludingTax: bigint;
  paidAt: Date;
};

const CheckoutSession = z.object({
  mode: z.string(),
  payment_status: z.string(),
  invoice: ref,
  payment_intent: ref,
  customer: ref,
  customer_details: z.object({ email: z.string().nullish() }).nullish(),
  currency: z.string().nullish(),
  amount_total: amount.nullish(),
  total_details: z.object({ amount_tax: amount.nullish() }).nullish(),
  created: amount,
});

/**
 * A paid one-off Checkout payment that created no invoice. Subscriptions and
 * invoiced payments are left to their invoices, so nothing counts twice.
 *
 * A session only says when it was made, and a bank debit or voucher pays
 * days later: pass when Stripe recorded the event reporting it paid.
 */
export function readOneOffCheckout(
  object: unknown,
  reportedPaidAt?: Date | null,
): OneOffPayment | null {
  const session = CheckoutSession.parse(object);
  if (
    session.mode !== "payment" ||
    session.payment_status !== "paid" ||
    session.invoice ||
    !session.payment_intent ||
    !session.currency
  ) {
    return null;
  }
  const total = BigInt(session.amount_total ?? 0);
  return {
    paymentIntentId: session.payment_intent,
    customerId: session.customer,
    customerEmail: session.customer_details?.email ?? null,
    currency: session.currency.toUpperCase(),
    paid: total,
    total,
    totalExcludingTax: total - BigInt(session.total_details?.amount_tax ?? 0),
    paidAt: reportedPaidAt ?? toDate(session.created),
  };
}

export type CapturedCharge = {
  chargeId: string;
  paymentIntentId: string | null;
  /** Only in older API versions; newer ones link payments via invoice payments. */
  invoiceId: string | null;
  customerId: string | null;
  /** The email the payment was made under, if Stripe has one. */
  customerEmail: string | null;
  currency: string;
  /** What was taken from the customer, tax included. */
  amount: bigint;
  paidAt: Date;
};

const Charge = z.object({
  id: z.string(),
  payment_intent: ref,
  invoice: ref,
  customer: ref,
  billing_details: z.object({ email: z.string().nullish() }).nullish(),
  receipt_email: z.string().nullish(),
  currency: z.string(),
  amount_captured: amount,
  captured: z.boolean(),
  status: z.string(),
  created: amount,
});

/**
 * A charge that took money, however it was made: Stripe's invoices and
 * Checkout, or a billing tool such as Chargebee charging through Stripe.
 * Null for a charge that's only authorized or failed.
 */
export function readCapturedCharge(object: unknown): CapturedCharge | null {
  const charge = Charge.parse(object);
  if (!charge.captured || charge.status !== "succeeded") return null;
  return {
    chargeId: charge.id,
    paymentIntentId: charge.payment_intent,
    invoiceId: charge.invoice,
    customerId: charge.customer,
    customerEmail:
      charge.billing_details?.email ?? charge.receipt_email ?? null,
    currency: charge.currency.toUpperCase(),
    amount: BigInt(charge.amount_captured),
    paidAt: toDate(charge.created),
  };
}

export type MoneyTakenBack = {
  /** The refund or dispute id. */
  id: string;
  paymentIntentId: string | null;
  amount: bigint;
  currency: string;
  status: string;
};

const RefundOrDispute = z.object({
  id: z.string(),
  payment_intent: ref,
  amount,
  currency: z.string(),
  status: z.string(),
});

/** A refund's or dispute's facts. */
export function readMoneyTakenBack(object: unknown): MoneyTakenBack {
  const parsed = RefundOrDispute.parse(object);
  return {
    id: parsed.id,
    paymentIntentId: parsed.payment_intent,
    amount: BigInt(parsed.amount),
    currency: parsed.currency.toUpperCase(),
    status: parsed.status,
  };
}

const InvoicePayment = z.object({
  invoice: ref,
  payment: z.object({ payment_intent: ref }).nullish(),
});

/** Which invoice a payment paid, from an invoice payment object. */
export function readInvoicePayment(
  object: unknown,
): { invoiceId: string; paymentIntentId: string } | null {
  const parsed = InvoicePayment.parse(object);
  const paymentIntentId = parsed.payment?.payment_intent;
  return parsed.invoice && paymentIntentId
    ? { invoiceId: parsed.invoice, paymentIntentId }
    : null;
}
