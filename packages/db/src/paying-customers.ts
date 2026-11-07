import {
  and,
  count,
  eq,
  exists,
  inArray,
  isNotNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { Executor } from "./client.ts";
import { commissions, ledgerEntries } from "./schema/commissions.ts";
import { referrals } from "./schema/tracking.ts";

/**
 * How many paying customers each affiliate has brought, for performance
 * tiers: their referred customers (in this mode) with at least one
 * commission that wasn't rejected and still nets more than zero in the
 * ledger (so a customer refunded, disputed or adjusted to nothing stops
 * counting; a held one with a positive net counts), plus imported customers
 * the old platform says paid. `including` counts one more referral
 * regardless, the customer whose payment is being earned on. Affiliates
 * with none are left out.
 */
export async function payingCustomerCounts(
  db: Executor,
  input: {
    affiliateIds: readonly string[];
    livemode: boolean;
    including?: string;
  },
): Promise<Map<string, number>> {
  if (input.affiliateIds.length === 0) return new Map();
  const earned = db
    .select({ id: commissions.id })
    .from(commissions)
    .where(
      and(
        eq(commissions.referralId, referrals.id),
        ne(commissions.review, "rejected"),
        sql`(select coalesce(sum(${ledgerEntries.amount}), 0) from ${ledgerEntries} where ${ledgerEntries.commissionId} = ${commissions.id}) > 0`,
      ),
    );
  const rows = await db
    .select({ affiliateId: referrals.affiliateId, customers: count() })
    .from(referrals)
    .where(
      and(
        inArray(referrals.affiliateId, [...input.affiliateIds]),
        eq(referrals.livemode, input.livemode),
        or(
          isNotNull(referrals.importedFirstPaidAt),
          exists(earned),
          input.including ? eq(referrals.id, input.including) : undefined,
        ),
      ),
    )
    .groupBy(referrals.affiliateId);
  return new Map(rows.map((row) => [row.affiliateId, row.customers]));
}
