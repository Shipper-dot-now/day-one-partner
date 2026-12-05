import {
  type CommissionRule,
  commissionableAmount,
  commissionFor,
  dueAt,
  money,
  type ReferralHistory,
} from "@dop/core";
import {
  affiliates,
  commissions,
  type Executor,
  lockWorkspaceMoney,
  type PaymentProvider,
  programs,
  promotionCodeAssignments,
  type Referral,
  referrals,
} from "@dop/db";
import { emitCommissionEvent } from "@dop/queue";
import type { CapturedCharge } from "@dop/stripe";
import { and, count, eq, min } from "drizzle-orm";
import { overLimit, reviewSale } from "./fraud.ts";
import {
  type InitialPaymentHistory,
  initialPaymentProgression,
} from "./initial-history.ts";
import { addEntry } from "./ledger.ts";
import { earningRule, ruleSnapshot } from "./tiers.ts";

/**
 * A payment by a possibly-referred customer: a Stripe invoice or Checkout
 * payment, or a Paddle transaction or Polar order (`provider` set, with
 * its id as providerPaymentId and the customer as customerId).
 */
export type Payment = {
  provider?: PaymentProvider;
  providerPaymentId?: string;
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

/** The fraud check for a commission about to be earned: clear or held. */
async function reviewEarning(
  db: Executor,
  {
    input,
    owner,
    referral,
    earned,
  }: {
    input: EarnInput;
    owner: {
      affiliate: typeof affiliates.$inferSelect;
      program: typeof programs.$inferSelect;
    };
    referral: Referral;
    earned: { amount: bigint; currency: string };
  },
) {
  return (
    overLimit(owner.program, earned) ??
    (await reviewSale(db, {
      workspaceId: input.workspaceId,
      livemode: input.livemode,
      affiliateId: owner.affiliate.id,
      stripeCustomerId: referral.stripeCustomerId,
      affiliateUserId: owner.affiliate.userId,
      customerEmail: input.payment.customerEmail,
      clickId: referral.clickId,
      viaSignup: referral.source === "signup",
      hashIp: input.hashIp,
      paidAds: owner.program.paidAdReferrals,
    }))
  );
}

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
function importReady(
  referral: Referral,
  input: EarnInput,
  rule: CommissionRule,
): boolean {
  // Only the activation worker may earn while its verified catch-up is pending.
  if (
    !referral.importedActivationReady &&
    input.migrationReferralId !== referral.id
  )
    return false;
  return referral.importedHistoryKnown || rule.duration.type === "lifetime";
}

/** Which payment a commission is for, in its provider's columns. */
function paymentColumns(payment: Payment) {
  if (payment.provider)
    return {
      provider: payment.provider,
      providerPaymentId: payment.providerPaymentId ?? null,
      providerCustomerId: payment.customerId,
    };
  return {
    stripeInvoiceId: payment.invoiceId,
    stripePaymentIntentId: payment.invoiceId ? null : payment.paymentIntentId,
    stripeCustomerId: payment.customerId,
  };
}

/**
 * Earns the commission on a referred customer's payment, once: works out
 * the amount from the affiliate's rule (their custom rate, else their
 * program's at the performance tier they've reached) and the customer's
 * history, holds it for review if it looks
 * like a self-referral, and records it in the ledger.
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
  const earning = await earningRule(db, { owner, referral });
  const { rule } = earning;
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

  const review = await reviewEarning(db, { input, owner, referral, earned });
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
      ...paymentColumns(payment),
      paidAmount: payment.paid,
      baseAmount: base.amount,
      saleCurrency: payment.currency,
      amount: earned.amount,
      currency: earned.currency,
      rule: ruleSnapshot(earning),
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
  await emitCommissionEvent(db, { type: "commission.created", commission });
  return "earned";
}
