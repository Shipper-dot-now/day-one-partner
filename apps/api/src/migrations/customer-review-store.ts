import {
  affiliates,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  lockWorkspaceMoney,
  migrationRecords,
  referrals,
  stripeConnections,
} from "@dop/db";
import type { CustomerReview } from "@dop/migrations/customer-contracts";
import { fingerprint, MigrationConflict } from "@dop/migrations/records";
import type { z } from "@hono/zod-openapi";
import { and, eq, sql } from "drizzle-orm";
import type { AppDeps } from "../context.ts";
import type { verifyCustomerBilling } from "./customer-billing.ts";

type ReviewInput = {
  workspaceId: string;
  customerId: string;
  userId: string;
  review: z.infer<typeof CustomerReview>;
  row: ImportedCustomer;
  verified: Awaited<ReturnType<typeof verifyCustomerBilling>>;
};
export async function saveCustomerReview(deps: AppDeps, input: ReviewInput) {
  await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    const [current] = await tx
      .select()
      .from(importedCustomers)
      .where(
        and(
          eq(importedCustomers.id, input.row.id),
          eq(importedCustomers.workspaceId, input.workspaceId),
        ),
      )
      .for("update");
    if (
      !current ||
      current.revision !== input.review.revision ||
      current.activationStatus === "queued"
    )
      throw new MigrationConflict(
        "This customer changed or is already activating. Reload its review.",
      );
    await assertConnectionUnchanged(tx, input.verified.connection);
    const [affiliate] = await tx
      .select()
      .from(affiliates)
      .where(
        and(
          eq(affiliates.workspaceId, input.workspaceId),
          eq(affiliates.programId, input.row.programId),
          eq(affiliates.id, input.review.affiliateId),
        ),
      );
    if (!affiliate)
      throw new MigrationConflict(
        "Choose a referrer from this customer's destination program.",
      );
    const [existing] = await tx
      .select({ id: referrals.id })
      .from(referrals)
      .where(
        and(
          eq(referrals.workspaceId, input.workspaceId),
          eq(referrals.livemode, input.row.livemode),
          eq(referrals.stripeCustomerId, input.verified.customerId),
        ),
      );
    if (existing && existing.id !== current.referralId)
      throw new MigrationConflict(
        "This Stripe customer already has attribution. Existing referrals are never overwritten.",
      );
    await preserveActivatedIdentity(tx, current, input.review);
    await tx
      .update(importedCustomers)
      .set({
        affiliateId: affiliate.id,
        attributionIssue: null,
        stripeCustomerId: input.verified.customerId,
        stripeAccountId: input.verified.connection.stripeAccountId,
        billingEvidence: input.review.billingEvidence,
        termsConfirmed: true,
        reviewedByUserId: input.userId,
        ...historyColumns(input.review.history),
        revision: sql`${importedCustomers.revision} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(importedCustomers.id, input.row.id),
          eq(importedCustomers.workspaceId, input.workspaceId),
        ),
      );
    await recordReview(tx, input, current);
  });
}
function historyColumns(history: z.infer<typeof CustomerReview>["history"]) {
  if (history.knowledge === "unknown")
    return {
      historyKnown: false,
      commissionedPayments: null,
      firstPaidAt: null,
      historyEvidence: null,
    };
  return {
    historyKnown: true,
    commissionedPayments: history.commissionedPayments,
    firstPaidAt: history.firstPaidAt ? new Date(history.firstPaidAt) : null,
    historyEvidence: history.evidence,
  };
}

async function assertConnectionUnchanged(
  tx: Executor,
  connection: Awaited<ReturnType<typeof verifyCustomerBilling>>["connection"],
) {
  const [activeConnection] = await tx
    .select()
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.id, connection.id),
        eq(stripeConnections.status, "active"),
        eq(stripeConnections.stripeAccountId, connection.stripeAccountId),
      ),
    );
  if (
    !activeConnection ||
    activeConnection.connectedAt.getTime() !== connection.connectedAt.getTime()
  )
    throw new MigrationConflict(
      "The Stripe connection changed during verification. Review again.",
    );
}

async function preserveActivatedIdentity(
  tx: Executor,
  current: ImportedCustomer,
  review: z.infer<typeof CustomerReview>,
) {
  if (!current.referralId) return;
  if (
    current.affiliateId !== review.affiliateId ||
    current.stripeCustomerId !== review.stripeCustomerId
  )
    throw new MigrationConflict(
      "Activated attribution cannot be reassigned. Review financial corrections with an operator.",
    );
  const history = historyColumns(review.history);
  await tx
    .update(referrals)
    .set({
      importedHistoryKnown: history.historyKnown,
      importedFirstPaidAt: history.firstPaidAt,
      importedCommissioned: history.commissionedPayments ?? 0,
    })
    .where(
      and(
        eq(referrals.id, current.referralId),
        eq(referrals.workspaceId, current.workspaceId),
      ),
    );
}

async function recordReview(
  tx: Executor,
  input: ReviewInput,
  current: ImportedCustomer,
) {
  await tx.insert(migrationRecords).values({
    workspaceId: current.workspaceId,
    source: current.source,
    sourceAccount: current.sourceAccount,
    livemode: current.livemode,
    kind: "customer_review",
    externalId: `${current.id}:${current.revision + 1}`,
    targetId: current.id,
    fingerprint: fingerprint(input.review),
    note: JSON.stringify(input.review),
    createdByUserId: input.userId,
  });
}
