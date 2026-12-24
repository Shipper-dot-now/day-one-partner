import { commissionableAmount, commissionFor, dueAt, money } from "@dop/core";
import {
  affiliates,
  type Commission,
  commissions,
  type Executor,
  lockWorkspaceMoney,
  type PaymentProvider,
  programs,
  type Referral,
} from "@dop/db";
import { emitCommissionEvent } from "@dop/queue";
import type { CapturedCharge } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { correctDisplacedRates } from "./displaced-rate.ts";
import { overLimit, reviewSale } from "./fraud.ts";
import {
  type InitialPaymentHistory,
  initialPaymentProgression,
} from "./initial-history.ts";
import { addEntry } from "./ledger.ts";
import {
  excludePayment,
  orderOf,
  settledDecision,
  supersede,
} from "./payment-order.ts";
import {
  importReady,
  outsideReferral,
  referralFor,
} from "./payment-referral.ts";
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
  /**
   * The daily check, looking at payments again: what a payment's own event
   * already settled stands. A capture before credit was never settled.
   */
  recheck?: boolean;
};

export type EarnOutcome =
  | "earned"
  | "already_earned"
  | "no_referral"
  | "affiliate_inactive"
  | "not_commissionable"
  | "before_referral";

const earliest = (known: Date | null, paidAt: Date) =>
  known && known < paidAt ? known : paidAt;

/** The fraud check for a commission about to be earned: clear or held. */
async function reviewEarning(
  db: Executor,
  {
    input,
    owner,
    referral,
    earned,
    firstPaidAt,
  }: {
    input: EarnInput;
    owner: {
      affiliate: typeof affiliates.$inferSelect;
      program: typeof programs.$inferSelect;
    };
    referral: Referral;
    earned: { amount: bigint; currency: string };
    /** When the customer first paid, by the commissions earned before. */
    firstPaidAt: Date | null;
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
      signup:
        referral.source === "signup"
          ? {
              firstPaidAt: input.payment.customerId
                ? earliest(firstPaidAt, input.payment.paidAt)
                : null,
            }
          : null,
      hashIp: input.hashIp,
      paidAds: owner.program.paidAdReferrals,
    }))
  );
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
 * like a self-referral, and records it in the ledger. A payment older than
 * ones already earned on takes the place of any its arrival puts past the
 * program's duration, so the result doesn't depend on the order events were
 * handled in.
 */
export async function earnCommission(
  db: Executor,
  input: EarnInput,
): Promise<EarnOutcome> {
  await lockWorkspaceMoney(db, input.workspaceId);
  const referral = await referralFor(db, input);
  if (!referral) return "no_referral";
  const outside = outsideReferral(referral, input);
  if (outside) return outside;
  const settled = await settledDecision(db, input, referral);
  if (settled) return settled;
  return earnEligiblePayment(db, input, referral);
}

async function earnEligiblePayment(
  db: Executor,
  input: EarnInput,
  referral: Referral,
): Promise<EarnOutcome> {
  const [owner] = await db
    .select({ affiliate: affiliates, program: programs })
    .from(affiliates)
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .where(eq(affiliates.id, referral.affiliateId));
  if (owner?.affiliate.status !== "approved") {
    return excludePayment(db, referral, input.payment, "affiliate_inactive");
  }

  const { payment } = input;
  const earning = await earningRule(db, { owner, referral });
  const { rule } = earning;
  if (!importReady(referral, rule, input.migrationReferralId))
    return "not_commissionable";
  const base = commissionableAmount({
    paid: money(payment.paid, payment.currency),
    total: payment.total,
    totalExcludingTax: payment.totalExcludingTax,
  });
  const order = await orderOf(db, { referral, paidAt: payment.paidAt });
  const progression =
    rule.initialReward && base.amount > 0n
      ? initialPaymentProgression({
          payment,
          referral,
          initialPayments: rule.initialReward.payments,
          history: input.initialPaymentHistory,
        })
      : undefined;
  const earned = commissionFor({
    rule,
    base,
    paidAt: payment.paidAt,
    history: { ...order.history, ...progression },
  });
  if (!earned)
    return excludePayment(db, referral, payment, "not_commissionable");

  const { firstPaidAt } = order.history;
  const sale = { input, owner, referral, earned, firstPaidAt };
  const review = await reviewEarning(db, sale);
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
      rule: {
        ...ruleSnapshot(earning),
        ...(progression && { saleId: progression.saleId }),
      },
      paidAt: payment.paidAt,
      dueAt: dueAt(payment.paidAt, owner.program.holdDays),
      review: pendingCatchup ? "held" : review.review,
      reviewReason: pendingCatchup ? "migration_catchup" : review.reason,
      providerEventId: input.providerEventId,
    })
    .onConflictDoNothing()
    .returning();
  if (!commission) return "already_earned";

  await recordEarned(db, commission);
  await supersede(db, {
    commissions: order.superseded,
    providerEventId: input.providerEventId,
  });
  if (input.initialPaymentHistory && progression)
    await correctDisplacedRates(
      db,
      order.standing,
      input.initialPaymentHistory,
      input.providerEventId,
    );
  return "earned";
}

async function recordEarned(db: Executor, commission: Commission) {
  await addEntry(db, {
    workspaceId: commission.workspaceId,
    livemode: commission.livemode,
    affiliateId: commission.affiliateId,
    commissionId: commission.id,
    kind: "earned",
    amount: commission.amount,
    currency: commission.currency,
    idempotencyKey: `earned:${commission.id}`,
    providerEventId: commission.providerEventId,
  });
  await emitCommissionEvent(db, { type: "commission.created", commission });
}
