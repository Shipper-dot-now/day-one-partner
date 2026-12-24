import { affiliates, type Executor, importedCustomers } from "@dop/db";
import {
  canWaitForPayment,
  signupHistoryKnown,
} from "@dop/migrations/customer-status";
import { and, eq, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm";

type CreditInput = {
  workspaceId: string;
  livemode: boolean;
  email: string | null;
  /** The billing tool's ID for the customer (Chargebee's handle). */
  billingReference: string | null;
  at: Date;
};

/**
 * An imported customer who isn't paying at the old platform (never paid,
 * or cancelled) and wasn't found in Stripe at the switch: credited to the
 * affiliate the old platform had once they become a Stripe customer. Found
 * by the billing tool's ID the source recorded for them (FirstPromoter's
 * UID is Chargebee's handle), else by email. Only one such sign-up may
 * match, their affiliate must still be approved, and it must be after the
 * switch and before the old platform's referral would have expired.
 */
export async function importedSignupCredit(db: Executor, input: CreditInput) {
  const profile = importedCustomers.profile;
  const matches = [
    input.billingReference
      ? sql`${profile}->>'uid' = ${input.billingReference}`
      : null,
    input.email
      ? sql`lower(${profile}->>'email') = ${input.email.toLowerCase()}`
      : null,
  ];
  for (const match of matches) {
    if (!match) continue;
    const found = await signupsMatching(db, input, match);
    // Two sign-ups under one ID or email: neither is credited.
    if (found.length) return found.length === 1 ? creditOf(found, input) : null;
  }
  return null;
}

function signupsMatching(db: Executor, input: CreditInput, match: SQL) {
  return db
    .select({
      id: importedCustomers.id,
      affiliateId: importedCustomers.affiliateId,
      programId: importedCustomers.programId,
      cutoverAt: importedCustomers.cutoverAt,
      eligible: canWaitForPayment,
      historyKnown: signupHistoryKnown,
      firstPaidAt: importedCustomers.firstPaidAt,
      commissioned: importedCustomers.commissionedPayments,
    })
    .from(importedCustomers)
    .innerJoin(
      affiliates,
      and(
        eq(affiliates.id, importedCustomers.affiliateId),
        eq(affiliates.workspaceId, importedCustomers.workspaceId),
        eq(affiliates.programId, importedCustomers.programId),
      ),
    )
    .where(
      and(
        eq(importedCustomers.workspaceId, input.workspaceId),
        eq(importedCustomers.livemode, input.livemode),
        // Never paid, or cancelled and not found in Stripe at the switch.
        or(
          eq(importedCustomers.awaitingFirstPayment, true),
          eq(importedCustomers.noLongerPaying, true),
        ),
        eq(importedCustomers.activationStatus, "inactive"),
        isNull(importedCustomers.referralId),
        isNotNull(importedCustomers.affiliateId),
        eq(affiliates.status, "approved"),
        match,
      ),
    )
    .limit(2);
}

function creditOf(
  found: Awaited<ReturnType<typeof signupsMatching>>,
  input: CreditInput,
) {
  const [only] = found;
  if (!only?.affiliateId || !only.eligible || input.at < only.cutoverAt)
    return null;
  return {
    importedCustomerId: only.id,
    importedCutoverAt: only.cutoverAt,
    importedHistoryKnown: only.historyKnown,
    importedCommissioned: only.commissioned ?? 0,
    importedFirstPaidAt: only.firstPaidAt,
    referredAt: null,
    affiliateId: only.affiliateId,
    programId: only.programId,
    clickId: null,
  };
}

/** Links an imported sign-up to the referral their first payment made. */
export async function linkImportedSignup(
  db: Executor,
  input: {
    importedCustomerId: string;
    referralId: string;
    stripeCustomerId: string | null;
  },
) {
  await db
    .update(importedCustomers)
    .set({
      referralId: input.referralId,
      stripeCustomerId: input.stripeCustomerId,
      activationStatus: "active",
      billingEvidence:
        "Became a Stripe customer after the switch, under the billing ID or email the old platform had for this sign-up.",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(importedCustomers.id, input.importedCustomerId),
        eq(importedCustomers.activationStatus, "inactive"),
      ),
    );
}
