import type { Schemas } from "@dop/api-client";

export const methodLabels: Record<Schemas["Payout"]["method"], string> = {
  paypal: "PayPal",
  wise: "Wise",
  managed: "Managed payouts",
};

export const payoutStatusLabels: Record<Schemas["Payout"]["status"], string> = {
  pending: "To pay",
  paid: "Paid",
  cancelled: "Cancelled",
  returned: "Returned",
};
