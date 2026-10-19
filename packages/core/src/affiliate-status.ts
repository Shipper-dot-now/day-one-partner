export type AffiliateStatus = "pending" | "approved" | "rejected" | "suspended";
export type AffiliateDecision = "approve" | "reject" | "suspend";

const outcome: Record<AffiliateDecision, AffiliateStatus> = {
  approve: "approved",
  reject: "rejected",
  suspend: "suspended",
};

const allowedFrom: Record<AffiliateDecision, readonly AffiliateStatus[]> = {
  approve: ["pending", "rejected", "suspended"],
  reject: ["pending"],
  suspend: ["approved"],
};

/**
 * The status a company's decision leads to, or null when it doesn't apply
 * (rejecting someone already approved means suspending them instead).
 */
export function decideAffiliate(
  status: AffiliateStatus,
  decision: AffiliateDecision,
): AffiliateStatus | null {
  return allowedFrom[decision].includes(status) ? outcome[decision] : null;
}
