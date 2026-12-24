import type { Schemas } from "@dop/api-client";

export const statusLabels: Record<Schemas["Commission"]["status"], string> = {
  pending: "Pending",
  due: "Due",
  held: "Held for review",
  rejected: "Rejected",
  reversed: "Reversed",
};

const entryLabels: Record<Schemas["CommissionEntry"]["kind"], string> = {
  earned: "Commission earned",
  refund: "Refund",
  refund_reversed: "Refund reversed",
  dispute: "Dispute",
  dispute_reinstated: "Disputed funds reinstated",
  rejected: "Commission rejected",
  superseded: "Replaced by an earlier payment",
  opening_balance: "Opening balance",
  payout: "Payout",
  payout_returned: "Payout returned",
  adjustment: "Adjusted by hand",
};

export function historyTitle(
  kind: Schemas["CommissionEntry"]["kind"],
  manual: boolean,
) {
  if (kind === "adjustment" && !manual) return "Commission rate corrected";
  return entryLabels[kind];
}
