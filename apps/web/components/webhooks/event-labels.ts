import type { WebhookEventType } from "@dop/core";

/** What each event means, in the dashboard's words. */
export const eventLabels: Record<WebhookEventType, string> = {
  "affiliate.created": "An affiliate applies or joins",
  "affiliate.updated":
    "An affiliate is approved, rejected or suspended, or their rate changes",
  "commission.created": "A commission is earned",
  "commission.updated":
    "A commission is reviewed, adjusted, refunded or disputed",
  "payout.paid": "A payout is marked paid",
  "payout.returned": "A paid payout comes back",
  "payout.cancelled": "A payout is cancelled",
};
