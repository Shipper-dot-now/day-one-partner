import { type Database, referrals } from "@dop/db";
import { and, eq } from "drizzle-orm";
import { creditFor } from "../attribution/attribute-sale.ts";
import {
  type PromotionCreditInput,
  promotionCredit,
} from "../attribution/promotion-code.ts";
import { earnsInitialRate } from "./affiliate-rule.ts";

/** A persisted referral wins, just as it does when the event is attributed. */
export async function initialRateTarget(input: {
  db: Database;
  workspaceId: string;
  customerId: string | null;
  paymentIntentId: string | null;
  referral: string | null;
  promotion: Omit<PromotionCreditInput, "workspaceId">;
}): Promise<{ existing: boolean } | null> {
  const { db, workspaceId, customerId, paymentIntentId, referral, promotion } =
    input;
  const subject = customerId
    ? eq(referrals.stripeCustomerId, customerId)
    : eq(referrals.stripePaymentIntentId, paymentIntentId ?? "");
  const [existing] = await db
    .select({ affiliateId: referrals.affiliateId })
    .from(referrals)
    .where(
      and(
        eq(referrals.workspaceId, workspaceId),
        eq(referrals.livemode, promotion.livemode),
        subject,
      ),
    );
  const credit =
    existing ??
    (await creditFor(db, {
      workspaceId,
      value: referral,
      at: promotion.eventCreatedAt,
    })) ??
    (await promotionCredit(db, { ...promotion, workspaceId }));
  if (!credit) return null;
  const initial = await earnsInitialRate(db, {
    workspaceId,
    affiliateId: credit.affiliateId,
  });
  return initial ? { existing: Boolean(existing) } : null;
}
