import { firstpromoterSource } from "./firstpromoter-source.ts";

// One promoter, as FirstPromoter reported them: $339.00 unpaid in the Gold
// campaign, of which $309.30 is "Due" (when `due` is 30_930) and the newest
// $29.70 still in FirstPromoter's hold period.

export const DAY_MS = 86_400_000;
export const daysAgo = (days: number) =>
  new Date(Date.now() - days * DAY_MS).toISOString();

function commission(id: number, amount: number, createdAt: string) {
  return {
    id,
    status: "approved",
    is_paid: false,
    amount,
    unit: "cash",
    sale_amount: amount * 5,
    original_sale_amount: amount * 5,
    original_sale_currency: "USD",
    created_at: createdAt,
    event_id: `in_${id}`,
    promoter_campaign: { campaign_id: 4210, promoter_id: 1 },
    referral: null,
  };
}

export function goldPromoterAccount(
  due: number,
  missingUnpaid?: "empty" | "paid",
  current: number | null = 33900,
) {
  return firstpromoterSource({
    promoters: [
      {
        id: 1,
        email: "rowan@tidewren-partners.example",
        name: "Rowan",
        balances: {
          ...(current !== null && { current_balance: { cash: current } }),
          camp_4210_pending_balance: { cash: due },
        },
        promoter_campaigns: [
          {
            id: 9,
            campaign_id: 4210,
            promoter_id: 1,
            state: "accepted",
            ref_token: "tidewren-partners",
            campaign: { id: 4210, name: "Gold Affiliates" },
          },
        ],
      },
    ],
    commissions: missingUnpaid
      ? remainingRows(missingUnpaid)
      : [
          commission(21, 4_950, daysAgo(33)),
          commission(22, 17_070, daysAgo(28)),
          commission(23, 2_970, daysAgo(28)),
          commission(24, 5_940, daysAgo(26)),
          commission(25, 2_970, daysAgo(2)),
        ],
  });
}

function remainingRows(kind: "empty" | "paid") {
  return kind === "empty"
    ? []
    : [{ ...commission(21, 4950, daysAgo(33)), is_paid: true }];
}
