import { z } from "zod";
import { safeSourceRows, sourceId, sourceRecords } from "./provider-shared.ts";
import type { SourceCommission, SourceRecord } from "./types.ts";

const commission = z.object({
  id: sourceId,
  promoter_campaign: z.object({ campaign_id: sourceId, promoter_id: sourceId }),
  referral: z.object({ id: sourceId }).nullable(),
  event_id: z.string().nullable(),
  commission_type: z.string(),
  status: z.string(),
  is_paid: z.boolean(),
  amount: z.number().int().safe(),
  unit: z.string(),
  created_at: z.string(),
  tier: z.number().optional(),
  is_split: z.boolean().optional(),
});
function commissionStatus(
  r: z.infer<typeof commission>,
): SourceCommission["status"] {
  if (r.is_paid) return "paid";
  return r.status === "denied" ? "excluded" : "unknown";
}
export function firstpromoterCommissions(body: unknown): SourceRecord[] {
  return safeSourceRows(body).flatMap((row) =>
    sourceRecords("commission", row, () => {
      const r = commission.parse(row);
      return [
        {
          kind: "commission",
          id: r.id,
          programId: r.promoter_campaign.campaign_id,
          promoterId: r.promoter_campaign.promoter_id,
          customerId: r.referral?.id ?? null,
          paymentId: r.event_id,
          paidAt: null,
          countsForHistory: null,
          amount: String(r.amount),
          currency: null,
          status: commissionStatus(r),
          issues:
            !r.is_paid && r.status !== "denied"
              ? [
                  "FirstPromoter does not supply commission currency or enough payout reconciliation data. Confirm the unpaid balance from its payout report.",
                ]
              : [],
        },
      ];
    }),
  );
}
