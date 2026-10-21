import { parseReferralToken } from "@dop/core";
import {
  affiliates,
  clicks,
  type Executor,
  referralCodes,
  referrals,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import { lockWorkspaceMoney } from "../commissions/lock.ts";
import {
  type PromotionCreditInput,
  promotionCredit,
} from "./promotion-code.ts";

type Credit = {
  affiliateId: string;
  programId: string;
  clickId: string | null;
};

/** The approved affiliate a referral value points to, in this workspace. */
async function creditFor(
  db: Executor,
  workspaceId: string,
  value: string | null,
): Promise<Credit | null> {
  const token = parseReferralToken(value);
  if (!token) return null;
  const approved = eq(affiliates.status, "approved");

  if (token.kind === "click") {
    const [click] = await db
      .select({
        affiliateId: clicks.affiliateId,
        programId: clicks.programId,
        clickId: clicks.id,
      })
      .from(clicks)
      .innerJoin(affiliates, eq(affiliates.id, clicks.affiliateId))
      .where(
        and(
          eq(clicks.id, token.clickId),
          eq(clicks.workspaceId, workspaceId),
          approved,
        ),
      );
    return click ?? null;
  }
  const [code] = await db
    .select({
      affiliateId: affiliates.id,
      programId: affiliates.programId,
    })
    .from(referralCodes)
    .innerJoin(affiliates, eq(affiliates.id, referralCodes.affiliateId))
    .where(
      and(
        eq(referralCodes.workspaceId, workspaceId),
        eq(referralCodes.code, token.code),
        approved,
      ),
    );
  return code ? { ...code, clickId: null } : null;
}

export type SaleInput = {
  workspaceId: string;
  livemode: boolean;
  /** client_reference_id or metadata.dop_referral, as Stripe holds it. */
  referral: string | null;
  stripeCustomerId: string | null;
  stripePaymentIntentId: string | null;
  source: "checkout" | "customer_metadata" | "subscription_metadata";
  providerEventId: string;
  promotion?: Omit<PromotionCreditInput, "workspaceId" | "livemode">;
};

export type AttributionOutcome =
  | "attributed"
  | "already_attributed"
  | "no_referral"
  | "unknown_referral";

/**
 * Credits a customer (or a guest payment) to the affiliate whose click or
 * code Stripe carried. The first credit wins and is never replaced: a later
 * checkout through someone else's link doesn't move an existing customer.
 */
export async function attributeSale(
  db: Executor,
  input: SaleInput,
): Promise<AttributionOutcome> {
  if (!input.referral && !input.promotion) return "no_referral";
  if (!input.stripeCustomerId && !input.stripePaymentIntentId) {
    return "no_referral";
  }
  await lockWorkspaceMoney(db, input.workspaceId);
  const link = await creditFor(db, input.workspaceId, input.referral);
  const promotion =
    !link && input.promotion
      ? await promotionCredit(db, {
          ...input.promotion,
          workspaceId: input.workspaceId,
          livemode: input.livemode,
        })
      : null;
  const credit = link ?? promotion;
  if (!credit) return "unknown_referral";

  const inserted = await db
    .insert(referrals)
    .values({
      workspaceId: input.workspaceId,
      livemode: input.livemode,
      stripeCustomerId: input.stripeCustomerId,
      stripePaymentIntentId: input.stripePaymentIntentId,
      source: promotion ? "promotion_code" : input.source,
      providerEventId: input.providerEventId,
      ...credit,
    })
    .onConflictDoNothing()
    .returning({ id: referrals.id });
  return inserted.length > 0 ? "attributed" : "already_attributed";
}
