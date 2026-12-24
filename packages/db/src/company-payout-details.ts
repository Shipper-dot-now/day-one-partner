import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { companyPayoutDetails } from "./schema/company-payout-details.ts";
import { type PayoutProfile, payoutProfiles } from "./schema/payouts.ts";

/** Where to pay someone: their account at PayPal or Wise. */
export type PayoutDetails = Pick<
  PayoutProfile,
  "method" | "email" | "accountName"
>;

type Relationship = { workspaceId: string; userId: string };

/**
 * Where this company may pay each of its people, as a subquery: the details
 * they entered, if they've agreed to this company, else the ones it imported
 * itself. Everything that shows or uses payout details for a company reads
 * them here, so no company sees what a person or another company gave
 * elsewhere.
 *
 * Its columns have names of their own, since Drizzle writes a subquery's
 * computed columns without the subquery's name.
 */
export function visiblePayoutDetails(db: Executor, workspaceId: string) {
  const company = companyPayoutDetails;
  const own = payoutProfiles;
  const email = sql<string>`coalesce(${own.email}, ${company.importedEmail})`;
  return db
    .select({
      userId: company.userId,
      method: sql<
        PayoutDetails["method"]
      >`coalesce(${own.method}, ${company.importedMethod})`.as("payout_method"),
      email: email.as("payout_email"),
      accountName:
        sql<string>`coalesce(${own.accountName}, ${company.importedAccountName})`.as(
          "payout_account_name",
        ),
    })
    .from(company)
    .leftJoin(
      own,
      and(
        eq(own.userId, company.userId),
        isNotNull(own.confirmedAt),
        isNotNull(company.sharedAt),
      ),
    )
    .where(and(eq(company.workspaceId, workspaceId), isNotNull(email)))
    .as("visible_payout_details");
}

/** Where this company may pay these people; those it can't are left out. */
export async function payoutDetailsFor(
  db: Executor,
  input: { workspaceId: string; userIds: string[] },
): Promise<Map<string, PayoutDetails>> {
  if (input.userIds.length === 0) return new Map();
  const visible = visiblePayoutDetails(db, input.workspaceId);
  const rows = await db
    .select()
    .from(visible)
    .where(inArray(visible.userId, input.userIds));
  return new Map(rows.map(({ userId, ...details }) => [userId, details]));
}

/**
 * The person agreed to this company (joined its program themselves, or
 * accepted it), so it may pay them where they said. Call it only for
 * something they did signed in, never for something the company did.
 */
export async function sharePayoutDetails(
  db: Executor,
  input: Relationship & { now: Date },
): Promise<void> {
  const { workspaceId, userId, now } = input;
  await db
    .insert(companyPayoutDetails)
    .values({ workspaceId, userId, sharedAt: now })
    .onConflictDoUpdate({
      target: [companyPayoutDetails.workspaceId, companyPayoutDetails.userId],
      set: { sharedAt: now },
      setWhere: isNull(companyPayoutDetails.sharedAt),
    });
}

/**
 * Where the company's old platform paid someone, for this company alone.
 * The first import of them wins.
 */
export async function importPayoutDetails(
  db: Executor,
  input: Relationship & PayoutDetails,
): Promise<void> {
  const { workspaceId, userId } = input;
  const imported = {
    importedMethod: input.method,
    importedEmail: input.email,
    importedAccountName: input.accountName,
  };
  await db
    .insert(companyPayoutDetails)
    .values({ workspaceId, userId, ...imported })
    .onConflictDoUpdate({
      target: [companyPayoutDetails.workspaceId, companyPayoutDetails.userId],
      set: imported,
      setWhere: isNull(companyPayoutDetails.importedEmail),
    });
}
