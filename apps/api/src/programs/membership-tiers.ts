import type { CommissionTier } from "@dop/core";
import {
  type Affiliate,
  type AffiliateCommissionRule,
  commissionTiersOf,
  type Database,
  type Program,
  payingCustomerCounts,
} from "@dop/db";

type MembershipRow = {
  affiliate: Affiliate;
  program: Program;
  rate: AffiliateCommissionRule | null;
};

export type MembershipTiers = {
  /** The program's tiers; null without any, or under a custom rate. */
  commissionTiers: CommissionTier[] | null;
  /** Paying customers as tiers count them; null when there are no tiers. */
  payingCustomers: number | null;
};

const NO_TIERS: MembershipTiers = {
  commissionTiers: null,
  payingCustomers: null,
};

/**
 * Each membership's performance tiers and how far the affiliate has got,
 * by affiliate ID. A custom rate replaces the program's rule, tiers
 * included, so those memberships have none.
 */
export async function membershipTiers(
  db: Database,
  rows: readonly MembershipRow[],
  livemode: boolean,
): Promise<(affiliateId: string) => MembershipTiers> {
  const tiers = new Map<string, CommissionTier[]>();
  for (const row of rows) {
    const found = row.rate ? null : commissionTiersOf(row.program);
    if (found) tiers.set(row.affiliate.id, found);
  }
  const counts = await payingCustomerCounts(db, {
    affiliateIds: [...tiers.keys()],
    livemode,
  });
  return (affiliateId) => {
    const commissionTiers = tiers.get(affiliateId);
    if (!commissionTiers) return NO_TIERS;
    return { commissionTiers, payingCustomers: counts.get(affiliateId) ?? 0 };
  };
}
