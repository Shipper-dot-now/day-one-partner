import { z } from "zod";
import { safeSourceRows, sourceId, sourceRecords } from "./provider-shared.ts";
import type { SourceCommission, SourceRecord } from "./types.ts";

const commission = z.object({
  id: sourceId,
  promoter_campaign: z.object({ campaign_id: sourceId, promoter_id: sourceId }),
  referral: z.object({ id: sourceId }).nullish(),
  event_id: z.string().nullish(),
  status: z.string(),
  is_paid: z.boolean(),
  /** Integer minor units of the account's currency, like Stripe's. */
  amount: z.number().int().safe(),
  unit: z.string(),
  created_at: z.string(),
  sale_amount: z.number().nullish(),
  original_sale_amount: z.number().nullish(),
  original_sale_currency: z.string().nullish(),
  fraud_check: z.string().nullish(),
  is_self_referral: z.boolean().nullish(),
});
type Commission = z.infer<typeof commission>;

/** FirstPromoter flagged it and held it back from approval. */
const suspected = (r: Commission) =>
  r.is_self_referral === true ||
  (r.fraud_check != null && r.fraud_check !== "no_suspicion");

/**
 * Approved and unpaid is owed now; pending waits for approval. A pending
 * commission FirstPromoter flagged as fraud or a self-referral isn't owed:
 * its own balances leave it out. Credits, points and free months aren't
 * money, so they never become a balance.
 */
function commissionStatus(r: Commission): SourceCommission["status"] {
  if (r.unit !== "cash" || r.status === "denied") return "excluded";
  if (r.is_paid) return "paid";
  if (r.status === "approved") return "payable";
  if (r.status === "pending") return suspected(r) ? "excluded" : "held";
  return "unknown";
}

/**
 * Commissions are in the account's currency, which the API doesn't name.
 * A sale FirstPromoter didn't convert (its amount equals the original) was
 * in that currency, so the sale's original currency is the commission's.
 * Anything else is left unknown rather than guessed.
 */
function commissionCurrency(r: Commission): string | null {
  const currency = r.original_sale_currency?.toUpperCase();
  const unconverted =
    r.sale_amount != null && r.sale_amount === r.original_sale_amount;
  return currency && /^[A-Z]{3}$/.test(currency) && unconverted
    ? currency
    : null;
}

export function firstpromoterCommissions(body: unknown): SourceRecord[] {
  return safeSourceRows(body).flatMap((row) =>
    sourceRecords("commission", row, () => {
      const r = commission.parse(row);
      const status = commissionStatus(r);
      const currency = commissionCurrency(r);
      const owed = status === "payable" || status === "held";
      return [
        {
          kind: "commission",
          id: r.id,
          programId: r.promoter_campaign.campaign_id,
          promoterId: r.promoter_campaign.promoter_id,
          customerId: r.referral?.id ?? null,
          paymentId: r.event_id ?? null,
          paidAt: null,
          createdAt: r.created_at,
          countsForHistory: null,
          amount: String(r.amount),
          currency,
          status,
          issues:
            owed && !currency
              ? [
                  "FirstPromoter converted this sale from another currency, so the commission's currency isn't known. Confirm the unpaid balance from its payout report.",
                ]
              : [],
        },
      ];
    }),
  );
}
