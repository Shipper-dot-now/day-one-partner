import { type Database, programs, referrals } from "@dop/db";
import { and, eq } from "drizzle-orm";
import { creditFor } from "../attribution/attribute-sale.ts";
import {
  type PromotionCreditInput,
  promotionCredit,
} from "../attribution/promotion-code.ts";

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
    .select({ programId: referrals.programId })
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
  const [program] = await db
    .select({ initial: programs.commissionInitialBasisPoints })
    .from(programs)
    .where(
      and(
        eq(programs.id, credit.programId),
        eq(programs.workspaceId, workspaceId),
      ),
    );
  return program?.initial !== null && program?.initial !== undefined
    ? { existing: Boolean(existing) }
    : null;
}
