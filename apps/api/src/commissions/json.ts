import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";

const status = z.enum(["pending", "due", "held", "rejected", "reversed"]);

export const CommissionJson = z
  .object({
    id: z.uuid(),
    affiliate: z.object({ id: z.uuid(), name: z.string(), email: z.string() }),
    /** Where the payment was made; the ids are that provider's. */
    provider: z.enum(["stripe", "paddle", "polar"]),
    stripeCustomerId: z.string().nullable(),
    stripeInvoiceId: z.string().nullable(),
    stripePaymentIntentId: z.string().nullable(),
    /** The Paddle or Polar customer, for those providers. */
    providerCustomerId: z.string().nullable(),
    /** The Paddle transaction or Polar order, for those providers. */
    providerPaymentId: z.string().nullable(),
    /** What the customer paid, tax included. */
    sale: MoneyJson,
    /** The commission as first earned. */
    earned: MoneyJson,
    /** What's left after refunds, disputes and rejection. */
    net: MoneyJson,
    status,
    reviewReason: z.string().nullable(),
    paidAt: z.iso.datetime(),
    dueAt: z.iso.datetime(),
  })
  .openapi("Commission");

/** Totals in one currency, by status, in minor units. */
export const CommissionTotalsJson = z
  .object({
    currency: z.string(),
    /** Still within the hold period. */
    pending: z.string(),
    /** Owed now, after payouts already made. */
    due: z.string(),
    /** Waiting for the company's review. */
    held: z.string(),
    /** Paid out so far. */
    paid: z.string(),
  })
  .openapi("CommissionTotals");

export const ReconciliationRunJson = z
  .object({
    status: z.enum(["matched", "fixed", "failed"]),
    checked: z.record(z.string(), z.number()),
    fixed: z.record(z.string(), z.number()),
    error: z.string().nullable(),
    finishedAt: z.iso.datetime(),
  })
  .openapi("ReconciliationRun");
