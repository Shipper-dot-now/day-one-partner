import {
  affiliates,
  type Database,
  type ImportedCustomer,
  importedCustomers,
  programs,
} from "@dop/db";
import { and, asc, count, eq, gt, not, sql } from "drizzle-orm";
import { CustomerStatus } from "./customer-contracts.ts";
import { MigrationNotFound } from "./upload-store.ts";

export function customerIssues(
  row: ImportedCustomer,
  duration: string,
  approved = true,
) {
  const issues: string[] = [];
  if (!row.affiliateId)
    issues.push(row.attributionIssue ?? "Referrer needs review.");
  if (!approved)
    issues.push("Referrer must be approved in the destination program.");
  if (!row.stripeCustomerId || !row.stripeAccountId)
    issues.push(
      "Verify the customer's identity in the connected Stripe account.",
    );
  if (
    !row.profile.referredAt ||
    new Date(row.profile.referredAt) > row.cutoverAt
  )
    issues.push(
      "Source referral date must be known and no later than cutover.",
    );
  // A cancelled customer is linked like any other: the referrer earns if
  // they come back, and nothing while they don't.
  if (
    row.profile.requiresReview ||
    row.profile.expiresAt ||
    (row.profile.cancelledAt && !row.noLongerPaying) ||
    ![
      "signup",
      "lead",
      "active",
      "conversion",
      "subscribed",
      "cancelled",
      "canceled",
    ].includes(row.profile.state?.toLowerCase() ?? "")
  )
    issues.push(
      "Source lifecycle or split terms need a supported resolution before activation.",
    );
  if (!row.historyKnown && duration !== "lifetime")
    issues.push(
      "The program needs verified commission history for its reward duration.",
    );
  if (!row.termsConfirmed)
    issues.push("Confirm the source campaign and destination reward terms.");
  return issues;
}
export function customerStatus(
  row: ImportedCustomer,
  duration: string,
  approved = true,
) {
  return CustomerStatus.parse({
    ...row,
    cutoverAt: row.cutoverAt.toISOString(),
    firstPaidAt: row.firstPaidAt?.toISOString() ?? null,
    issues: customerIssues(row, duration, approved),
  });
}
export async function customerRecord(
  db: Database,
  workspaceId: string,
  id: string,
) {
  const [item] = await db
    .select({
      row: importedCustomers,
      duration: programs.commissionDuration,
      affiliateStatus: affiliates.status,
    })
    .from(importedCustomers)
    .innerJoin(
      programs,
      and(
        eq(programs.id, importedCustomers.programId),
        eq(programs.workspaceId, workspaceId),
      ),
    )
    .leftJoin(
      affiliates,
      and(
        eq(affiliates.id, importedCustomers.affiliateId),
        eq(affiliates.workspaceId, workspaceId),
      ),
    )
    .where(
      and(
        eq(importedCustomers.workspaceId, workspaceId),
        eq(importedCustomers.id, id),
      ),
    );
  if (!item) throw new MigrationNotFound("Customer import not found.");
  return item;
}
const unlinked = sql`${importedCustomers.activationStatus} not in ('active', 'queued')`;
/** Never paid at the source, and not yet linked to anyone in Stripe. */
const waitingForPayment = sql`(${importedCustomers.awaitingFirstPayment} and ${unlinked})`;
/** Cancelled at the source, and not found in Stripe. */
const cancelled = sql`(${importedCustomers.noLongerPaying} and ${unlinked})`;
/** Nothing to review: they aren't paying, and aren't in Stripe. */
const notPaying = sql`(${waitingForPayment} or ${cancelled})`;

export async function listCustomers(
  db: Database,
  workspaceId: string,
  cursor?: string,
) {
  const scope = eq(importedCustomers.workspaceId, workspaceId);
  const rows = await db
    .select({
      row: importedCustomers,
      duration: programs.commissionDuration,
      affiliateStatus: affiliates.status,
    })
    .from(importedCustomers)
    .innerJoin(
      programs,
      and(
        eq(programs.id, importedCustomers.programId),
        eq(programs.workspaceId, workspaceId),
      ),
    )
    .leftJoin(
      affiliates,
      and(
        eq(affiliates.id, importedCustomers.affiliateId),
        eq(affiliates.workspaceId, workspaceId),
      ),
    )
    // Those who aren't paying and aren't in Stripe have nothing to review.
    .where(
      and(
        scope,
        not(notPaying),
        cursor ? gt(importedCustomers.id, cursor) : undefined,
      ),
    )
    .orderBy(asc(importedCustomers.id))
    .limit(51);
  const [counts] = await db
    .select({
      total: count(),
      active: count(
        sql`case when ${importedCustomers.activationStatus} = 'active' then 1 end`,
      ),
      queued: count(
        sql`case when ${importedCustomers.activationStatus} = 'queued' then 1 end`,
      ),
      unresolvedReferrer: count(
        sql`case when ${importedCustomers.affiliateId} is null and not ${notPaying} then 1 end`,
      ),
      unverifiedBilling: count(
        sql`case when ${importedCustomers.stripeCustomerId} is null and not ${notPaying} then 1 end`,
      ),
      awaitingPayment: count(sql`case when ${waitingForPayment} then 1 end`),
      cancelled: count(sql`case when ${cancelled} then 1 end`),
    })
    .from(importedCustomers)
    .where(scope);
  return {
    customers: rows
      .slice(0, 50)
      .map(({ row, duration, affiliateStatus }) =>
        customerStatus(row, duration, affiliateStatus === "approved"),
      ),
    nextCursor: rows.length > 50 ? (rows[49]?.row.id ?? null) : null,
    counts: counts ?? {
      total: 0,
      active: 0,
      queued: 0,
      unresolvedReferrer: 0,
      unverifiedBilling: 0,
      awaitingPayment: 0,
      cancelled: 0,
    },
  };
}
