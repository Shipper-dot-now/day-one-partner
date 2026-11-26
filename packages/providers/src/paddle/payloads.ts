import { z } from "zod";

/** Paddle's amounts: integer strings in the currency's minor unit. */
const amount = z
  .string()
  .regex(/^-?\d+$/)
  .transform((value) => BigInt(value));

/** Where our tracking script and docs put the referral. */
const CustomData = z
  .record(z.string(), z.unknown())
  .nullish()
  .transform((data) => {
    const referral = data?.dop_referral;
    return typeof referral === "string" && referral.trim()
      ? referral.trim()
      : null;
  });

const Transaction = z.object({
  id: z.string(),
  status: z.string(),
  customer_id: z.string().nullish(),
  subscription_id: z.string().nullish(),
  custom_data: CustomData,
  billed_at: z.string().nullish(),
  created_at: z.string(),
  details: z.object({
    totals: z.object({
      total: amount,
      tax: amount,
      grand_total: amount.nullish(),
      currency_code: z.string(),
    }),
  }),
  payments: z
    .array(
      z.object({
        status: z.string(),
        captured_at: z.string().nullish(),
      }),
    )
    .nullish(),
});

/** A completed Paddle transaction: one payment by a customer. */
export type PaddlePayment = {
  transactionId: string;
  customerId: string;
  subscriptionId: string | null;
  /** The referral passed at checkout, copied onto every renewal. */
  referral: string | null;
  currency: string;
  /** Charged after any customer credit, tax included. */
  paid: bigint;
  total: bigint;
  totalExcludingTax: bigint;
  paidAt: Date;
};

/**
 * A completed transaction that took money, from an event's data; null for
 * anything else (other statuses, free or credit-only transactions, or no
 * customer).
 */
export function readPaddlePayment(data: unknown): PaddlePayment | null {
  const parsed = Transaction.safeParse(data);
  if (!parsed.success) return null;
  const transaction = parsed.data;
  const { totals } = transaction.details;
  const paid = totals.grand_total ?? totals.total;
  if (
    transaction.status !== "completed" ||
    !transaction.customer_id ||
    paid <= 0n ||
    totals.total <= 0n
  )
    return null;
  const captured = transaction.payments?.find(
    (payment) => payment.status === "captured" && payment.captured_at,
  )?.captured_at;
  return {
    transactionId: transaction.id,
    customerId: transaction.customer_id,
    subscriptionId: transaction.subscription_id ?? null,
    referral: transaction.custom_data,
    currency: totals.currency_code.toUpperCase(),
    paid,
    total: totals.total,
    totalExcludingTax: totals.total - totals.tax,
    paidAt: new Date(
      captured ?? transaction.billed_at ?? transaction.created_at,
    ),
  };
}

const Adjustment = z.object({
  id: z.string(),
  action: z.string(),
  status: z.string(),
  transaction_id: z.string(),
  customer_id: z.string().nullish(),
  totals: z.object({ total: amount, currency_code: z.string() }),
});

/** A Paddle refund or chargeback, and what it means for commission. */
export type PaddleAdjustment = {
  adjustmentId: string;
  transactionId: string;
  kind: "refund" | "dispute";
  /** take: money left; restore: it came back; reverse_dispute: see below. */
  move: "take" | "restore" | "reverse_dispute";
  /** What the customer got back, tax included, as a positive amount. */
  amount: bigint;
  currency: string;
};

/**
 * How an adjustment moves commission; null when it doesn't. Refunds count
 * once Paddle approves them. A chargeback takes money as soon as it's
 * made (unless Paddle rejects it); Paddle marks it reversed, and makes a
 * chargeback_reverse, when the money comes back. Credits are left alone: they lower what the customer
 * pays later, so later payments already earn less.
 */
export function readPaddleAdjustment(data: unknown): PaddleAdjustment | null {
  const parsed = Adjustment.safeParse(data);
  if (!parsed.success) return null;
  const adjustment = parsed.data;
  const base = {
    adjustmentId: adjustment.id,
    transactionId: adjustment.transaction_id,
    amount:
      adjustment.totals.total < 0n
        ? -adjustment.totals.total
        : adjustment.totals.total,
    currency: adjustment.totals.currency_code.toUpperCase(),
  };
  if (adjustment.action === "refund" && adjustment.status === "approved")
    return { ...base, kind: "refund", move: "take" };
  if (adjustment.action === "chargeback") {
    if (adjustment.status === "reversed")
      return { ...base, kind: "dispute", move: "restore" };
    // Paddle makes chargebacks itself once the money is gone.
    if (adjustment.status !== "rejected")
      return { ...base, kind: "dispute", move: "take" };
  }
  if (
    adjustment.action === "chargeback_reverse" &&
    adjustment.status === "approved"
  )
    return { ...base, kind: "dispute", move: "reverse_dispute" };
  return null;
}
