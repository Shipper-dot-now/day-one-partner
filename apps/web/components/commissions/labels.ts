import type { Schemas } from "@dop/api-client";

export const statusLabels: Record<Schemas["Commission"]["status"], string> = {
  pending: "Pending",
  due: "Due",
  held: "Held for review",
  rejected: "Rejected",
  reversed: "Refunded",
};
