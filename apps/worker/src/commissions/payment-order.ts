import {
  type CommissionDuration,
  pastDuration,
  type ReferralHistory,
} from "@dop/core";
import {
  type Commission,
  commissions,
  type Executor,
  providerEvents,
  type Referral,
} from "@dop/db";
import { emitCommissionEvent } from "@dop/queue";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { EarnInput } from "./earn.ts";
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
): Promise<{ history: ReferralHistory; superseded: Commission[] }> {
  const rows = await db
    .select()
    .from(commissions)
    .where(eq(commissions.referralId, referral.id));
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

/**
 * Whether the daily check should leave a payment as it is: it would take
 * the place of later ones, but its own event was already handled, and what
 * was settled then isn't rewritten.
 */
export async function alreadySettled(
  db: Executor,
  { workspaceId, livemode, payment, recheck }: EarnInput,
  { superseded }: { superseded: Commission[] },
): Promise<boolean> {
  if (!recheck || superseded.length === 0) return false;
  const object = sql`${providerEvents.payload} -> 'data' -> 'object'`;
  const ofPayment = payment.invoiceId
    ? and(
        eq(providerEvents.type, "invoice.paid"),
        sql`${object} ->> 'customer' = ${payment.customerId}`,
        sql`${object} ->> 'id' = ${payment.invoiceId}`,
      )
    : and(
        inArray(providerEvents.type, ["charge.succeeded", "charge.captured"]),
        sql`${object} ->> 'payment_intent' = ${payment.paymentIntentId}`,
      );
  const [event] = await db
    .select({ id: providerEvents.id })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, workspaceId),
        eq(providerEvents.livemode, livemode),
        isNotNull(providerEvents.processedAt),
        ofPayment,
      ),
    )
    .limit(1);
  return Boolean(event);
}
