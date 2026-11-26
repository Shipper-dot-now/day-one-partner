import { type CommissionRule, commissionStatus } from "@dop/core";
import {
  affiliateCommissionRules,
  affiliates,
  commissionRuleOf,
  commissions,
  type Executor,
  ledgerEntries,
  payouts,
  referralCodes,
  user,
} from "@dop/db";
import { asc, eq, sql } from "drizzle-orm";

/*
 * Webhook events carry their object in the shape the API returns it
 * (Affiliate, Commission and Payout in the OpenAPI document), plus the
 * program's id where the API leaves it out. Built here, inside the
 * transaction that changed the object, so the API and the worker send the
 * same shape. apps/api/src/routes/webhook-events.test.ts keeps them equal.
 */

const moneyJson = (amount: bigint | string, currency: string) => ({
  amount: amount.toString(),
  currency,
});

function ruleJson({ reward, duration, initialReward }: CommissionRule) {
  return {
    reward:
      reward.type === "flat"
        ? {
            type: "flat" as const,
            amount: moneyJson(reward.amount.amount, reward.amount.currency),
          }
        : reward,
    duration,
    ...(initialReward ? { initialReward } : {}),
  };
}

/** An affiliate as GET …/programs/{programId}/affiliates lists them. */
export async function affiliateWebhookData(tx: Executor, affiliateId: string) {
  const [row] = await tx
    .select({
      affiliate: affiliates,
      name: user.name,
      email: user.email,
      rate: affiliateCommissionRules,
    })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId))
    .leftJoin(
      affiliateCommissionRules,
      eq(affiliateCommissionRules.affiliateId, affiliates.id),
    )
    .where(eq(affiliates.id, affiliateId));
  if (!row) throw new Error("Affiliate of a webhook event missing");
  const codes = await tx
    .select({ code: referralCodes.code })
    .from(referralCodes)
    .where(eq(referralCodes.affiliateId, affiliateId))
    .orderBy(asc(referralCodes.createdAt));
  const { affiliate, rate } = row;
  return {
    id: affiliate.id,
    programId: affiliate.programId,
    name: row.name,
    email: row.email,
    status: affiliate.status,
    applicationNote: affiliate.applicationNote,
    codes: codes.map((code) => code.code),
    appliedAt: affiliate.appliedAt.toISOString(),
    decidedAt: affiliate.decidedAt?.toISOString() ?? null,
    commission: rate ? ruleJson(commissionRuleOf(rate)) : null,
  };
}

/** A commission as GET …/commissions lists it, with what's left of it now. */
export async function commissionWebhookData(
  tx: Executor,
  commissionId: string,
) {
  const [row] = await tx
    .select({
      commission: commissions,
      name: user.name,
      email: user.email,
      net: sql<string>`(select coalesce(sum(${ledgerEntries.amount}), 0) from ${ledgerEntries} where ${ledgerEntries.commissionId} = ${commissions.id})`,
    })
    .from(commissions)
    .innerJoin(affiliates, eq(affiliates.id, commissions.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(eq(commissions.id, commissionId));
  if (!row) throw new Error("Commission of a webhook event missing");
  const { commission: c } = row;
  const net = BigInt(row.net);
  return {
    id: c.id,
    programId: c.programId,
    affiliate: { id: c.affiliateId, name: row.name, email: row.email },
    provider: c.provider,
    stripeCustomerId: c.stripeCustomerId,
    stripeInvoiceId: c.stripeInvoiceId,
    stripePaymentIntentId: c.stripePaymentIntentId,
    providerCustomerId: c.providerCustomerId,
    providerPaymentId: c.providerPaymentId,
    sale: moneyJson(c.paidAmount, c.saleCurrency),
    earned: moneyJson(c.amount, c.currency),
    net: moneyJson(net, c.currency),
    status: commissionStatus({
      review: c.review,
      net,
      dueAt: c.dueAt,
      now: new Date(),
    }),
    reviewReason: c.reviewReason,
    paidAt: c.paidAt.toISOString(),
    dueAt: c.dueAt.toISOString(),
  };
}

/** A payout as GET …/payout-batches lists it. */
export async function payoutWebhookData(tx: Executor, payoutId: string) {
  const [row] = await tx
    .select({ payout: payouts, name: user.name, email: user.email })
    .from(payouts)
    .innerJoin(affiliates, eq(affiliates.id, payouts.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(eq(payouts.id, payoutId));
  if (!row) throw new Error("Payout of a webhook event missing");
  const { payout: p } = row;
  return {
    id: p.id,
    affiliate: { id: p.affiliateId, name: row.name, email: row.email },
    amount: moneyJson(p.amount, p.currency),
    method: p.method,
    recipientEmail: p.recipientEmail,
    recipientName: p.recipientName,
    status: p.status,
    paidAt: p.paidAt?.toISOString() ?? null,
    cancelledAt: p.cancelledAt?.toISOString() ?? null,
    returnedAt: p.returnedAt?.toISOString() ?? null,
    sentVia: p.sentVia,
    sentAt: p.sentAt?.toISOString() ?? null,
    providerStatus: p.providerStatus,
    providerError: p.providerError,
  };
}
