import {
  type CommissionDuration,
  pastDuration,
  type ReferralHistory,
} from "@dop/core";
import {
  type Commission,
  commissionExclusions,
  commissions,
  type Executor,
  providerEvents,
  type Referral,
  referrals,
} from "@dop/db";
import { emitCommissionEvent } from "@dop/queue";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { customerOfEvent, intentOfEvent } from "../stripe-events/references.ts";
import type { EarnInput, Payment } from "./earn.ts";
import { addEntry, commissionTotals } from "./ledger.ts";

/** The part of a commission's rule snapshot that says how long it earns for. */
const RuleDuration = z.object({
  duration: z.discriminatedUnion("type", [
    z.object({ type: z.literal("once") }),
    z.object({ type: z.literal("months"), months: z.number().int() }),
    z.object({ type: z.literal("lifetime") }),
  ]),
});

/** Null for a snapshot that doesn't say, which is then left alone. */
function durationIn(rule: unknown): CommissionDuration | null {
  return RuleDuration.safeParse(rule).data?.duration ?? null;
}

/**
 * Where a payment falls among those its customer already earned on, by when
 * they were paid: Stripe doesn't promise event order, so later ones may be
 * here first. `superseded` are the later commissions that only earned
 * because this payment hadn't arrived: under the rule each was earned by,
 * they're past its duration now. The rest count as the customer's history.
 */
export async function orderOf(
  db: Executor,
  { referral, paidAt }: { referral: Referral; paidAt: Date },
): Promise<{
  history: ReferralHistory;
  standing: Commission[];
  superseded: Commission[];
}> {
  const rows = await db
    .select()
    .from(commissions)
    .where(
      and(
        eq(commissions.referralId, referral.id),
        isNull(commissions.reassignedAt),
      ),
    );
  const firstPaidAt = referral.importedFirstPaidAt ?? paidAt;
  const superseded = rows.filter((row) => {
    if (row.paidAt <= paidAt) return false;
    const duration = durationIn(row.rule);
    return (
      duration !== null &&
      pastDuration(duration, { firstPaidAt, paidAt: row.paidAt })
    );
  });
  const standing = rows.filter((row) => !superseded.includes(row));
  const first = standing.reduce<Date | null>(
    (at, row) => (at && at <= row.paidAt ? at : row.paidAt),
    null,
  );
  return {
    history: {
      firstPaidAt: referral.importedFirstPaidAt ?? first,
      commissioned: standing.length + referral.importedCommissioned,
    },
    standing,
    superseded,
  };
}

/** The ledger key of the entry that supersedes a commission, once. */
export const supersededKey = (commissionId: string) =>
  `superseded:${commissionId}`;

/**
 * Takes back what's left of commissions an earlier payment took the place
 * of, each as a new ledger entry. One already paid out comes off the next
 * payout, as a refund does.
 */
export async function supersede(
  db: Executor,
  input: { commissions: Commission[]; providerEventId: string | null },
): Promise<void> {
  for (const commission of input.commissions) {
    const { net } = await commissionTotals(db, commission.id);
    const added = await addEntry(db, {
      workspaceId: commission.workspaceId,
      livemode: commission.livemode,
      affiliateId: commission.affiliateId,
      commissionId: commission.id,
      kind: "superseded",
      amount: net > 0n ? -net : 0n,
      currency: commission.currency,
      idempotencyKey: supersededKey(commission.id),
      providerEventId: input.providerEventId,
    });
    if (!added || net <= 0n) continue;
    // Not announced to the affiliate as earned, if it hasn't been yet.
    await db
      .update(commissions)
      .set({ earnedNotifiedAt: new Date() })
      .where(
        and(
          eq(commissions.id, commission.id),
          isNull(commissions.earnedNotifiedAt),
        ),
      );
    await emitCommissionEvent(db, {
      type: "commission.updated",
      change: "superseded",
      commission,
    });
  }
}

function paymentKey(payment: Payment) {
  if (payment.provider)
    return `${payment.provider}:${payment.providerPaymentId}`;
  if (payment.invoiceId) return `invoice:${payment.invoiceId}`;
  return `payment:${payment.paymentIntentId}`;
}

export async function excludePayment(
  db: Executor,
  referral: Referral,
  payment: Payment,
  reason: "affiliate_inactive" | "not_commissionable",
) {
  if (payment.paid > 0n)
    await db
      .insert(commissionExclusions)
      .values({
        workspaceId: referral.workspaceId,
        livemode: referral.livemode,
        referralId: referral.id,
        affiliateId: referral.affiliateId,
        paymentKey: paymentKey(payment),
        reason,
      })
      .onConflictDoNothing();
  return reason;
}

function identifies(payment: Payment) {
  if (payment.provider)
    return and(
      eq(commissions.provider, payment.provider),
      eq(commissions.providerPaymentId, payment.providerPaymentId ?? ""),
    );
  if (payment.invoiceId)
    return eq(commissions.stripeInvoiceId, payment.invoiceId);
  return and(
    isNull(commissions.stripeInvoiceId),
    eq(commissions.stripePaymentIntentId, payment.paymentIntentId ?? ""),
  );
}

/** Check both positive and negative decisions before using today's rule. */
export async function settledDecision(
  db: Executor,
  input: EarnInput,
  referral: Referral,
) {
  const { workspaceId, livemode, payment } = input;
  const [earned] = await db
    .select({ id: commissions.id })
    .from(commissions)
    .where(
      and(
        eq(commissions.workspaceId, workspaceId),
        eq(commissions.livemode, livemode),
        isNull(commissions.reassignedAt),
        identifies(payment),
      ),
    )
    .limit(1);
  if (earned) return "already_earned";
  const [skip] = await db
    .select({ reason: commissionExclusions.reason })
    .from(commissionExclusions)
    .where(
      and(
        eq(commissionExclusions.workspaceId, workspaceId),
        eq(commissionExclusions.livemode, livemode),
        eq(commissionExclusions.referralId, referral.id),
        eq(commissionExclusions.affiliateId, referral.affiliateId),
        eq(commissionExclusions.paymentKey, paymentKey(payment)),
      ),
    );
  if (skip) return skip.reason;
  // Before exclusions were stored, only an event processed with its
  // referral is evidence of a decision. Import catch-up can defer earning.
  if (
    input.recheck &&
    !referral.importedCutoverAt &&
    (await previouslyHandled(db, input, referral))
  )
    return "not_commissionable";
  return null;
}

async function previouslyHandled(
  db: Executor,
  { workspaceId, livemode, payment }: EarnInput,
  referral: Referral,
): Promise<boolean> {
  const object = sql`${providerEvents.payload} -> 'data' -> 'object'`;
  const ofPayment = payment.invoiceId
    ? and(
        eq(providerEvents.type, "invoice.paid"),
        sql`${customerOfEvent} = ${payment.customerId}`,
        sql`${object} ->> 'id' = ${payment.invoiceId}`,
      )
    : and(
        inArray(providerEvents.type, ["charge.succeeded", "charge.captured"]),
        sql`${intentOfEvent} = ${payment.paymentIntentId}`,
        sql`${object} ->> 'captured' = 'true'`,
      );
  const [event] = await db
    .select({ id: providerEvents.id })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, workspaceId),
        eq(providerEvents.livemode, livemode),
        eq(providerEvents.provider, "stripe"),
        isNotNull(providerEvents.processedAt),
        sql`${providerEvents.processedAt} >= ${referral.createdAt.toISOString()}::timestamptz`,
        ofPayment,
      ),
    )
    .limit(1);
  return Boolean(event);
}

/** Avoid requesting fresh initial rate evidence for settled exclusions.
 * The earning transaction still checks the current winner under lock. */
export async function stripeExclusions(
  db: Executor,
  scope: { workspaceId: string; livemode: boolean },
  customerId: string,
  keys: string[],
) {
  const rows = await db
    .select({ key: commissionExclusions.paymentKey })
    .from(commissionExclusions)
    .innerJoin(referrals, eq(referrals.id, commissionExclusions.referralId))
    .where(
      and(
        eq(commissionExclusions.workspaceId, scope.workspaceId),
        eq(commissionExclusions.livemode, scope.livemode),
        eq(commissionExclusions.affiliateId, referrals.affiliateId),
        eq(referrals.stripeCustomerId, customerId),
        inArray(commissionExclusions.paymentKey, keys),
      ),
    );
  return new Set(rows.map((row) => row.key));
}
