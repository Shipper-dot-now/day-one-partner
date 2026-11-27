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
});
type Commission = z.infer<typeof commission>;

/**
 * Approved and unpaid is owed now. Pending waits for the company's
 * approval, and comes across held for its review here: that covers the
 * ones FirstPromoter flagged as possible fraud or a self-referral, which
 * sit in its review queue until someone decides. Dropping them would lose
 * that queue when the company leaves FirstPromoter; held, nothing is paid
 * until the company releases it, and it can reverse what it would have
 * denied. Credits, points and free months aren't money, so they never
 * become a balance.
 */
function commissionStatus(r: Commission): SourceCommission["status"] {
  if (r.unit !== "cash" || r.status === "denied") return "excluded";
  if (r.is_paid) return "paid";
  if (r.status === "approved") return "payable";
  if (r.status === "pending") return "held";
  return "unknown";
}

/** Why an owed commission's currency isn't known from the commission alone. */
export const CONVERTED_SALE =
  "FirstPromoter converted this sale from another currency, so the commission's currency isn't known. Confirm the unpaid balance from its payout report.";

/**
 * Commissions are in the account's currency, which the API doesn't name.
 * A sale FirstPromoter didn't convert (its amount equals the original) was
 * in that currency, so the sale's original currency is the commission's.
 * On a converted sale it's left unknown here; once all the commissions are
 * read, firstpromoter-currency.ts gives it the account's currency.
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
          issues: owed && !currency ? [CONVERTED_SALE] : [],
        },
      ];
    }),
  );
}
