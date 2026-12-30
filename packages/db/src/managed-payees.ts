import { and, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { companyPayoutDetails } from "./schema/company-payout-details.ts";
import {
  managedPayoutRecipients,
  managedPayoutTaxForms,
} from "./schema/managed-payouts.ts";
import { payoutAccounts } from "./schema/payouts.ts";

/**
 * The people this company may pay through managed payouts: it has turned
 * them on (an active `managed` payout account), and each person shared
 * their details with it, has an account with the service that can receive
 * money, and has a tax form on file that hasn't expired. Anyone else is
 * paid by PayPal or Wise, if they gave those.
 */
export async function managedPayees(
  db: Executor,
  input: {
    workspaceId: string;
    livemode: boolean;
    userIds: string[];
    now: Date;
  },
): Promise<Set<string>> {
  if (input.userIds.length === 0) return new Set();
  const [account] = await db
    .select({ id: payoutAccounts.id })
    .from(payoutAccounts)
    .where(
      and(
        eq(payoutAccounts.workspaceId, input.workspaceId),
        eq(payoutAccounts.provider, "managed"),
        eq(payoutAccounts.livemode, input.livemode),
        eq(payoutAccounts.status, "active"),
      ),
    );
  if (!account) return new Set();
  const rows = await db
    .select({ userId: managedPayoutRecipients.userId })
    .from(managedPayoutRecipients)
    .innerJoin(
      companyPayoutDetails,
      and(
        eq(companyPayoutDetails.userId, managedPayoutRecipients.userId),
        eq(companyPayoutDetails.workspaceId, input.workspaceId),
        isNotNull(companyPayoutDetails.sharedAt),
      ),
    )
    .innerJoin(
      managedPayoutTaxForms,
      and(
        eq(managedPayoutTaxForms.userId, managedPayoutRecipients.userId),
        eq(managedPayoutTaxForms.status, "on_file"),
        or(
          isNull(managedPayoutTaxForms.expiresAt),
          gt(managedPayoutTaxForms.expiresAt, input.now),
        ),
      ),
    )
    .where(
      and(
        inArray(managedPayoutRecipients.userId, input.userIds),
        eq(managedPayoutRecipients.livemode, input.livemode),
        eq(managedPayoutRecipients.status, "active"),
      ),
    );
  return new Set(rows.map((row) => row.userId));
}
