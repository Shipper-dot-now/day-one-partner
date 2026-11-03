import {
  affiliates,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
} from "@dop/db";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

/**
 * An imported sign-up who never paid at the old platform, under this email:
 * credited to the affiliate the old platform had once they become a Stripe
 * customer. Only one such sign-up may match, their affiliate must still be
 * approved, and it must be after the switch and before the old platform's
 * referral would have expired.
 */
export async function importedSignupCredit(
  db: Executor,
  input: { workspaceId: string; livemode: boolean; email: string; at: Date },
) {
  const found = await db
    .select({
      id: importedCustomers.id,
      affiliateId: importedCustomers.affiliateId,
      programId: importedCustomers.programId,
      cutoverAt: importedCustomers.cutoverAt,
      profile: importedCustomers.profile,
    })
    .from(importedCustomers)
    .innerJoin(affiliates, eq(affiliates.id, importedCustomers.affiliateId))
    .where(
      and(
        eq(importedCustomers.workspaceId, input.workspaceId),
        eq(importedCustomers.livemode, input.livemode),
        eq(importedCustomers.awaitingFirstPayment, true),
        eq(importedCustomers.activationStatus, "inactive"),
        isNull(importedCustomers.referralId),
        isNotNull(importedCustomers.affiliateId),
        eq(affiliates.status, "approved"),
        sql`lower(${importedCustomers.profile}->>'email') = ${input.email.toLowerCase()}`,
      ),
    )
    .limit(2);
  const [only] = found;
  if (!only?.affiliateId || found.length > 1) return null;
  if (input.at < only.cutoverAt || expired(only.profile, input.at)) return null;
  return {
    importedCustomerId: only.id,
    affiliateId: only.affiliateId,
    programId: only.programId,
    clickId: null,
  };
}

function expired(profile: ImportedCustomer["profile"], at: Date) {
  return profile.expiresAt !== null && new Date(profile.expiresAt) < at;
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
        "Became a Stripe customer after the switch, under the email the old platform had for this sign-up.",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(importedCustomers.id, input.importedCustomerId),
        eq(importedCustomers.activationStatus, "inactive"),
      ),
    );
}
