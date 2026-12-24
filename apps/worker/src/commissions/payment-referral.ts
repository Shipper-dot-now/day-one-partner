import type { CommissionRule } from "@dop/core";
import {
  type Executor,
  promotionCodeAssignments,
  type Referral,
  referrals,
} from "@dop/db";
import { MigrationConflict } from "@dop/migrations/records";
import { and, eq } from "drizzle-orm";
import type { EarnInput, EarnOutcome, Payment } from "./earn.ts";

/**
 * Stripe can record a subscription's first invoice a little before the
 * checkout that referred it; payments this close to the referral still
 * earn.
 */
const REFERRAL_SKEW_MS = 60 * 60 * 1000;

/**
 * How a payment names its customer: the provider's customer for Paddle and
 * Polar; for Stripe, the customer, else the payment.
 */
function paymentSubject(payment: Payment) {
  if (payment.provider) {
    return payment.customerId
      ? and(
          eq(referrals.provider, payment.provider),
          eq(referrals.providerCustomerId, payment.customerId),
        )
      : null;
  }
  if (payment.customerId) {
    return eq(referrals.stripeCustomerId, payment.customerId);
  }
  if (payment.paymentIntentId) {
    return eq(referrals.stripePaymentIntentId, payment.paymentIntentId);
  }
  return null;
}

/**
 * The referral behind a payment, locked so commissions for one customer
 * are worked out one at a time (each depends on the ones before it).
 */
export async function referralFor(
  db: Executor,
  { workspaceId, livemode, payment }: EarnInput,
): Promise<Referral | null> {
  const subject = paymentSubject(payment);
  if (!subject) return null;
  const [referral] = await db
    .select()
    .from(referrals)
    .where(
      and(
        eq(referrals.workspaceId, workspaceId),
        eq(referrals.livemode, livemode),
        subject,
      ),
    )
    .for("update");
  if (referral?.promotionCodeAssignmentId) {
    const [assignment] = await db
      .select({ assignedAt: promotionCodeAssignments.assignedAt })
      .from(promotionCodeAssignments)
      .where(
        eq(promotionCodeAssignments.id, referral.promotionCodeAssignmentId),
      );
    if (!assignment || payment.paidAt < assignment.assignedAt) return null;
  }
  return referral ?? null;
}

/** Payments the referral doesn't cover: imported history, or pre-referral. */
export function outsideReferral(
  referral: Referral,
  { payment, migrationReferralId }: EarnInput,
): EarnOutcome | null {
  // Only the activation worker may earn while its verified catch-up is pending.
  if (!referral.importedActivationReady && migrationReferralId !== referral.id)
    return "not_commissionable";
  if (
    referral.importedCutoverAt &&
    payment.paidAt <= referral.importedCutoverAt
  )
    return "not_commissionable";
  // A customer who paid for months before being referred earns the
  // affiliate nothing for those months. A customer credited by hand earns
  // from the moment of the credit, with no allowance for skew: the old
  // platform may already have paid for anything earlier.
  const skew = referral.source === "manual" ? 0 : REFERRAL_SKEW_MS;
  if (
    referral.referredAt &&
    payment.paidAt.getTime() < referral.referredAt.getTime() - skew
  )
    return "before_referral";
  return null;
}

/** Imported customers earn only once activated and with enough history. */
export function importReady(
  referral: Referral,
  rule: CommissionRule,
  migrationReferralId: string | undefined,
): boolean {
  if (referral.importedHistoryKnown || rule.duration.type === "lifetime")
    return true;
  // A rule can change after the worker checked the profile. Roll back the
  // batch so it cannot mark this payment processed without its history.
  if (migrationReferralId === referral.id)
    throw new MigrationConflict(
      "The program needs verified commission history for its reward duration.",
    );
  return false;
}
