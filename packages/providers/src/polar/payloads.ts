import { z } from "zod";

const Metadata = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
  .nullish();

/** A metadata value as a referral, if it's a non-empty string. */
function referralIn(
  metadata: z.infer<typeof Metadata>,
  key: string,
): string | null {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const Order = z.object({
  id: z.string(),
  paid: z.boolean(),
  status: z.string(),
  created_at: z.string(),
  customer_id: z.string(),
  subscription_id: z.string().nullish(),
  currency: z.string(),
  net_amount: z.number().int(),
  tax_amount: z.number().int(),
  total_amount: z.number().int(),
  metadata: Metadata,
  customer: z
    .object({ email: z.string().nullish(), metadata: Metadata })
    .nullish(),
});

/** A paid Polar order: one payment by a customer. */
export type PolarPayment = {
  orderId: string;
  customerId: string;
  customerEmail: string | null;
  subscriptionId: string | null;
  /**
   * The referral: our `dop_referral` metadata, else the `reference_id` a
   * checkout link was opened with (our script adds it), else the
   * customer's own `dop_referral`.
   */
  referral: string | null;
  fallbackReferrals?: string[];
  currency: string;
  /** Tax included. */
  paid: bigint;
  total: bigint;
  /** After discounts, before tax. */
  totalExcludingTax: bigint;
  paidAt: Date;
};

const PAID = new Set(["paid", "partially_refunded", "refunded"]);

/** A paid order that took money, from an event's data; null otherwise. */
export function readPolarPayment(data: unknown): PolarPayment | null {
  const parsed = Order.safeParse(data);
  if (!parsed.success) return null;
  const order = parsed.data;
  if (!order.paid || !PAID.has(order.status) || order.total_amount <= 0)
    return null;
  const [referral, ...fallbackReferrals] = [
    referralIn(order.metadata, "dop_referral"),
    referralIn(order.metadata, "reference_id"),
    referralIn(order.customer?.metadata, "dop_referral"),
  ].filter((value) => value !== null);
  return {
    orderId: order.id,
    customerId: order.customer_id,
    customerEmail: order.customer?.email ?? null,
    subscriptionId: order.subscription_id ?? null,
    referral: referral ?? null,
    ...(fallbackReferrals.length && { fallbackReferrals }),
    currency: order.currency.toUpperCase(),
    paid: BigInt(order.total_amount),
    total: BigInt(order.total_amount),
    totalExcludingTax: BigInt(order.net_amount),
    paidAt: new Date(order.created_at),
  };
}

const Refund = z.object({
  id: z.string(),
  status: z.string(),
  order_id: z.string(),
  amount: z.number().int(),
  tax_amount: z.number().int(),
  currency: z.string(),
  dispute: z.unknown().nullish(),
});

const Dispute = z.object({
  id: z.string(),
  status: z.string(),
  order_id: z.string(),
  amount: z.number().int(),
  tax_amount: z.number().int(),
  currency: z.string(),
});

/** A Polar refund or lost or won dispute, and what it means for commission. */
export type PolarTakeBack = {
  objectId: string;
  orderId: string;
  kind: "refund" | "dispute";
  move: "take" | "restore";
  /** What the customer got back, tax included. */
  amount: bigint;
  currency: string;
};

/**
 * How a refund moves commission: a succeeded refund takes it back. A
 * refund made for a dispute is skipped, since the dispute itself is
 * counted (see readPolarDispute).
 */
export function readPolarRefund(data: unknown): PolarTakeBack | null {
  const parsed = Refund.safeParse(data);
  if (!parsed.success) return null;
  const refund = parsed.data;
  if (refund.status !== "succeeded" || refund.dispute) return null;
  return {
    objectId: refund.id,
    orderId: refund.order_id,
    kind: "refund",
    move: "take",
    amount: BigInt(refund.amount + refund.tax_amount),
    currency: refund.currency.toUpperCase(),
  };
}

/** A lost dispute takes commission back; a won one, after, restores it. */
export function readPolarDispute(data: unknown): PolarTakeBack | null {
  const parsed = Dispute.safeParse(data);
  if (!parsed.success) return null;
  const dispute = parsed.data;
  if (dispute.status !== "lost" && dispute.status !== "won") return null;
  return {
    objectId: dispute.id,
    orderId: dispute.order_id,
    kind: "dispute",
    move: dispute.status === "lost" ? "take" : "restore",
    amount: BigInt(dispute.amount + dispute.tax_amount),
    currency: dispute.currency.toUpperCase(),
  };
}
