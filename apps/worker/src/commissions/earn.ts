import {
  commissionableAmount,
  commissionFor,
  dueAt,
  money,
  type ReferralHistory,
} from "@dop/core";
import {
  affiliates,
  commissionRuleOf,
  commissions,
  type Executor,
  lockWorkspaceMoney,
  programs,
  promotionCodeAssignments,
  type Referral,
  referrals,
} from "@dop/db";
import type { CapturedCharge } from "@dop/stripe";
import { and, count, eq, min } from "drizzle-orm";
import { reviewSale } from "./fraud.ts";
import {
  type InitialPaymentHistory,
  initialPaymentProgression,
} from "./initial-history.ts";
import { addEntry } from "./ledger.ts";

/** A payment by a possibly-referred customer, from an invoice or Checkout. */
export type Payment = {
  /** Null for one-off Checkout payments, which have no invoice. */
  invoiceId: string | null;
  paymentIntentId: string | null;
  customerId: string | null;
  customerEmail: string | null;
  currency: string;
  paid: bigint;
  total: bigint;
  totalExcludingTax: bigint;
  paidAt: Date;
};

/**
 * A payment a billing tool such as Chargebee made through Stripe. Stripe
 * sees only the total charged, so tax the tool added can't be taken out.
 */
export function chargePayment(
  charge: CapturedCharge & { paymentIntentId: string },
): Payment {
  return {
    invoiceId: null,
    paymentIntentId: charge.paymentIntentId,
    customerId: charge.customerId,
    customerEmail: charge.customerEmail,
    currency: charge.currency,
    paid: charge.amount,
    total: charge.amount,
    totalExcludingTax: charge.amount,
    paidAt: charge.paidAt,
  };
}

export type EarnInput = {
  workspaceId: string;
  livemode: boolean;
  payment: Payment;
  providerEventId: string | null;
  hashIp: (ip: string) => string;
  /** Only the activation worker may earn while its verified catch-up is pending. */
  migrationReferralId?: string;
  initialPaymentHistory?: InitialPaymentHistory | undefined;
};

export type EarnOutcome =
  | "earned"
  | "already_earned"
  | "no_referral"
  | "affiliate_inactive"
  | "not_commissionable"
  | "before_referral";

/**
 * Stripe can record a subscription's first invoice a little before the
 * checkout that referred it; payments this close to the referral still
 * earn.
 */
const REFERRAL_SKEW_MS = 60 * 60 * 1000;

/** How a payment names its customer: the Stripe customer, else the payment. */
function paymentSubject(payment: Payment) {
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
async function referralFor(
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

async function historyOf(
  db: Executor,
  referral: Referral,
): Promise<ReferralHistory> {
  const [history] = await db
    .select({ firstPaidAt: min(commissions.paidAt), commissioned: count() })
    .from(commissions)
    .where(eq(commissions.referralId, referral.id));
  return {
    firstPaidAt: referral.importedFirstPaidAt ?? history?.firstPaidAt ?? null,
    commissioned: (history?.commissioned ?? 0) + referral.importedCommissioned,
  };
}

/** Payments the referral doesn't cover: imported history, or pre-referral. */
function outsideReferral(
  referral: Referral,
  payment: Payment,
): EarnOutcome | null {
  if (
    referral.importedCutoverAt &&
    payment.paidAt <= referral.importedCutoverAt
  )
    return "not_commissionable";
  // A customer who paid for months before being referred earns the
  // affiliate nothing for those months.
  if (
    referral.referredAt &&
    payment.paidAt.getTime() < referral.referredAt.getTime() - REFERRAL_SKEW_MS
  )
    return "before_referral";
  return null;
}

/** Imported customers earn only once activated and with enough history. */
function importReady(
  referral: Referral,
  input: EarnInput,
  rule: ReturnType<typeof commissionRuleOf>,
): boolean {
  // Only the activation worker may earn while its verified catch-up is pending.
  if (
    !referral.importedActivationReady &&
    input.migrationReferralId !== referral.id
  )
    return false;
  return referral.importedHistoryKnown || rule.duration.type === "lifetime";
}

/**
 * Earns the commission on a referred customer's payment, once: works out
 * the amount from the program's rule and the customer's history, holds it
 * for review if it looks like a self-referral, and records it in the ledger.
 */
export async function earnCommission(
  db: Executor,
  input: EarnInput,
): Promise<EarnOutcome> {
  await lockWorkspaceMoney(db, input.workspaceId);
  const referral = await referralFor(db, input);
  if (!referral) return "no_referral";
  const outside = outsideReferral(referral, input.payment);
  if (outside) return outside;
  const [owner] = await db
    .select({ affiliate: affiliates, program: programs })
    .from(affiliates)
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .where(eq(affiliates.id, referral.affiliateId));
  if (owner?.affiliate.status !== "approved") {
    return "affiliate_inactive";
  }

  const { payment } = input;
  const rule = commissionRuleOf(owner.program);
  if (!importReady(referral, input, rule)) return "not_commissionable";
  const base = commissionableAmount({
    paid: money(payment.paid, payment.currency),
    total: payment.total,
    totalExcludingTax: payment.totalExcludingTax,
  });
  const earned = commissionFor({
    rule,
    base,
    paidAt: payment.paidAt,
    history: {
      ...(await historyOf(db, referral)),
      ...(rule.initialReward && base.amount > 0n
        ? initialPaymentProgression({
            payment,
            referral,
            initialPayments: rule.initialReward.payments,
            history: input.initialPaymentHistory,
          })
        : {}),
    },
  });
  if (!earned) return "not_commissionable";

  const review = await reviewSale(db, {
    affiliateUserId: owner.affiliate.userId,
    customerEmail: payment.customerEmail,
    clickId: referral.clickId,
    hashIp: input.hashIp,
  });
  const pendingCatchup =
    !referral.importedActivationReady && review.review === "clear";
  const [commission] = await db
    .insert(commissions)
    .values({
      workspaceId: input.workspaceId,
      programId: owner.program.id,
      affiliateId: owner.affiliate.id,
      referralId: referral.id,
      livemode: input.livemode,
      stripeInvoiceId: payment.invoiceId,
      stripePaymentIntentId: payment.invoiceId ? null : payment.paymentIntentId,
      stripeCustomerId: payment.customerId,
      paidAmount: payment.paid,
      baseAmount: base.amount,
      saleCurrency: payment.currency,
      amount: earned.amount,
      currency: earned.currency,
      rule: ruleSnapshot(rule),
      paidAt: payment.paidAt,
      dueAt: dueAt(payment.paidAt, owner.program.holdDays),
      review: pendingCatchup ? "held" : review.review,
      reviewReason: pendingCatchup ? "migration_catchup" : review.reason,
      providerEventId: input.providerEventId,
    })
    .onConflictDoNothing()
    .returning();
  if (!commission) return "already_earned";

  await addEntry(db, {
    workspaceId: input.workspaceId,
    livemode: commission.livemode,
    affiliateId: commission.affiliateId,
    commissionId: commission.id,
    kind: "earned",
    amount: commission.amount,
    currency: commission.currency,
    idempotencyKey: `earned:${commission.id}`,
    providerEventId: input.providerEventId,
  });
  return "earned";
}

/** The rule as plain JSON (bigints as strings), kept with the commission. */
function ruleSnapshot(rule: ReturnType<typeof commissionRuleOf>) {
  return {
    reward:
      rule.reward.type === "flat"
        ? {
            type: "flat",
            amount: rule.reward.amount.amount.toString(),
            currency: rule.reward.amount.currency,
          }
        : rule.reward,
    duration: rule.duration,
    ...(rule.initialReward ? { initialReward: rule.initialReward } : {}),
  };
}
