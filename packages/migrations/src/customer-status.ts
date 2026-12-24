import {
  affiliateCommissionRules,
  affiliates,
  type Database,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  programs,
} from "@dop/db";
import { and, asc, count, eq, gt, inArray, not, sql } from "drizzle-orm";
import { CustomerStatus } from "./customer-contracts.ts";
import {
  expiryNeedsReview,
  reviewProfile,
  SOURCE_ID_EVIDENCE,
  staleBillingProof,
} from "./source-customers.ts";
import { MigrationNotFound } from "./upload-store.ts";

const supportedStates = [
  "signup",
  "lead",
  "active",
  "conversion",
  "subscribed",
  "cancelled",
  "canceled",
];

export function customerLifecycleIssues(row: ImportedCustomer) {
  const issues: string[] = [];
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
    expiryNeedsReview(row.profile.original) ||
    row.profile.expiresAt ||
    // Older readers dropped dates with no timezone. Rewardful deliberately
    // clears the visitor cookie date for identified leads and conversions.
    (row.source !== "rewardful" &&
      ["expiresAt", "expires_at"].some(
        (key) => String(row.profile.original[key] ?? "").trim() !== "",
      )) ||
    (row.profile.cancelledAt && !row.noLongerPaying) ||
    !supportedStates.includes(row.profile.state?.toLowerCase() ?? "")
  )
    issues.push(
      "Source lifecycle or split terms need a supported resolution before activation.",
    );
  return issues;
}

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
  if (!row.stripeCustomerId || !row.stripeAccountId || staleBillingProof(row))
    issues.push(
      "Verify the customer's identity in the connected Stripe account.",
    );
  issues.push(...customerLifecycleIssues(row));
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
    // These are the two defaults used by the dashboard's billing form.
    profile: reviewProfile(row),
    ...(!row.referralId &&
      staleBillingProof(row) && {
        stripeCustomerId: null,
        billingEvidence: null,
      }),
    cutoverAt: row.cutoverAt.toISOString(),
    firstPaidAt: row.firstPaidAt?.toISOString() ?? null,
    issues: customerIssues(row, duration, approved),
  });
}
export async function customerRecord(
  db: Executor,
  workspaceId: string,
  id: string,
) {
  const [item] = await db
    .select({
      row: importedCustomers,
      duration: effectiveDuration,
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
        eq(affiliates.programId, importedCustomers.programId),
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
// Only a sign-up explicitly classified as never paid can supply zero
// without a count. Rewardful has its own commission history to verify.
export const signupHistoryKnown = sql<boolean>`(${importedCustomers.historyKnown} or
  (${importedCustomers.awaitingFirstPayment} and ${importedCustomers.source} <> 'rewardful'))`;

// The affiliate override replaces the program rule for both review and earning.
const effectiveDuration = sql<string>`coalesce(
  (select ${affiliateCommissionRules.commissionDuration} from ${affiliateCommissionRules}
    where ${affiliateCommissionRules.affiliateId} = ${importedCustomers.affiliateId}
      and ${affiliateCommissionRules.workspaceId} = ${importedCustomers.workspaceId}),
  (select ${programs.commissionDuration} from ${programs}
    where ${programs.id} = ${importedCustomers.programId}
      and ${programs.workspaceId} = ${importedCustomers.workspaceId})
)`;

// Keep unresolved terms in Customer review. The same predicate guards
// late matches by billing reference or email, including older saved profiles.
const profile = importedCustomers.profile;
const stripeId = sql<string>`${profile}->>'stripeCustomerId'`;
const original = sql`${profile}->'original'`;
// Same source fields as inferredStripeId, used by the label scan and counts.
export const inferredBillingId = sql`(
  trim(${original}->>'stripeCustomerId') is distinct from ${stripeId}
  and trim(${original}->>'stripe_customer_id') is distinct from ${stripeId}
  and (${importedCustomers.source} <> 'rewardful' or (
    trim(${original}->'customer'->>'id') is distinct from ${stripeId}
    and trim(${original}->>'customer.id') is distinct from ${stripeId}
  ))
)`;
const needsBilling = sql`(${importedCustomers.stripeCustomerId} is null or (
  ${importedCustomers.revision} = 0 and ${importedCustomers.stripeCustomerId} = ${stripeId}
  and ${importedCustomers.billingEvidence} like ${`${SOURCE_ID_EVIDENCE}%`} and ${inferredBillingId}
))`;
const supportedState = inArray(
  sql`lower(coalesce(${profile}->>'state', ''))`,
  supportedStates,
);
export const canWaitForPayment = sql<boolean>`(
  ${importedCustomers.activationError} is null
  and ${importedCustomers.stripeCustomerId} is null
  and ${profile}->>'stripeCustomerId' is null
  and cardinality(${importedCustomers.billingReferenceMatches}) = 0
  and ${profile}->>'requiresReview' = 'false'
  and lower(trim(coalesce(${profile}->'original'->>'is_expired', ''))) in ('', '0', 'false')
  and (${importedCustomers.source} = 'rewardful' or (
    trim(coalesce(${profile}->'original'->>'expiresAt', '')) = ''
    and trim(coalesce(${profile}->'original'->>'expires_at', '')) = ''
  ))
  and ${profile}->>'expiresAt' is null
  and (${profile}->>'cancelledAt' is null or ${importedCustomers.noLongerPaying})
  and ${supportedState}
  and ${profile}->>'referredAt' is not null
  and (${profile}->>'referredAt')::timestamptz <= ${importedCustomers.cutoverAt}
  and (${importedCustomers.affiliateId} is null or ${signupHistoryKnown} or ${effectiveDuration} = 'lifetime')
)`;

const unlinked = sql`${importedCustomers.activationStatus} not in ('active', 'queued')`;
/** Never paid at the source, and not yet linked to anyone in Stripe. */
const waitingForPayment = sql`(${importedCustomers.awaitingFirstPayment} and ${unlinked} and ${canWaitForPayment})`;
/** Cancelled at the source, and not found in Stripe. */
const cancelled = sql`(${importedCustomers.noLongerPaying} and ${unlinked} and ${canWaitForPayment})`;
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
      duration: effectiveDuration,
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
        eq(affiliates.programId, importedCustomers.programId),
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
        sql`case when ${needsBilling} and not ${notPaying} then 1 end`,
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
