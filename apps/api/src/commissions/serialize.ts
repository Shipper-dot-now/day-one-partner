import { commissionStatus } from "@dop/core";
import type { Commission } from "@dop/db";
import type { z } from "@hono/zod-openapi";
import type { CommissionJson } from "./json.ts";

export const moneyJson = (amount: bigint | string, currency: string) => ({
  amount: amount.toString(),
  currency,
});

export function commissionToJson(input: {
  commission: Commission;
  net: bigint;
  affiliate: { id: string; name: string; email: string };
  now: Date;
}): z.infer<typeof CommissionJson> {
  const { commission: c, net, affiliate, now } = input;
  return {
    id: c.id,
    affiliate,
    provider: c.provider,
    stripeCustomerId: c.stripeCustomerId,
    stripeInvoiceId: c.stripeInvoiceId,
    stripePaymentIntentId: c.stripePaymentIntentId,
    providerCustomerId: c.providerCustomerId,
    providerPaymentId: c.providerPaymentId,
    sale: moneyJson(c.paidAmount, c.saleCurrency),
    earned: moneyJson(c.amount, c.currency),
    net: moneyJson(net, c.currency),
    status: c.reassignedAt
      ? "reversed"
      : commissionStatus({ review: c.review, net, dueAt: c.dueAt, now }),
    reviewReason: c.reviewReason,
    paidAt: c.paidAt.toISOString(),
    dueAt: c.dueAt.toISOString(),
  };
}
