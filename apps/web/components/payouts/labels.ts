import type { Schemas } from "@dop/api-client";

export const methodLabels: Record<Schemas["PayoutProfile"]["method"], string> =
  {
    paypal: "PayPal",
    wise: "Wise",
  };

export const payoutStatusLabels: Record<Schemas["Payout"]["status"], string> = {
  pending: "To pay",
  paid: "Paid",
  cancelled: "Cancelled",
  returned: "Returned",
};
