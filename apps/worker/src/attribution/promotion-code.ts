import { affiliates, type Executor, promotionCodeAssignments } from "@dop/db";
import { and, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";

const reference = z.union([z.string(), z.object({ id: z.string() })]).nullish();
const discount = z.union([z.string(), z.object({ promotion_code: reference })]);
const discounts = z.object({
  discounts: z.array(discount).nullish(),
  discount: discount.nullish(),
});

/** Coupon IDs and unexpanded discount IDs never identify a promotion code. */
export function promotionCodeIds(object: unknown): string[] {
  const parsed = discounts.parse(object);
  const values = [...(parsed.discounts ?? []), parsed.discount];
  return [
    ...new Set(
      values.flatMap((value) => {
        if (!value || typeof value === "string") return [];
        const code = value.promotion_code;
        if (!code) return [];
        return [typeof code === "string" ? code : code.id];
      }),
    ),
  ];
}

export type PromotionCreditInput = {
  workspaceId: string;
  stripeAccountId: string | null;
  livemode: boolean;
  promotionCodeIds: string[];
  eventCreatedAt: Date;
  paidAt?: Date | null;
};

/** Multiple assigned codes are ambiguous and earn no new attribution. */
export async function promotionCredit(
  db: Executor,
  input: PromotionCreditInput,
) {
  if (!input.stripeAccountId || input.promotionCodeIds.length === 0)
    return null;
  const rows = await db
    .select({
      affiliateId: promotionCodeAssignments.affiliateId,
      programId: promotionCodeAssignments.programId,
      promotionCodeAssignmentId: promotionCodeAssignments.id,
    })
    .from(promotionCodeAssignments)
    .innerJoin(
      affiliates,
      and(
        eq(affiliates.id, promotionCodeAssignments.affiliateId),
        eq(affiliates.workspaceId, promotionCodeAssignments.workspaceId),
        eq(affiliates.programId, promotionCodeAssignments.programId),
      ),
    )
    .where(
      and(
        eq(promotionCodeAssignments.workspaceId, input.workspaceId),
        eq(promotionCodeAssignments.stripeAccountId, input.stripeAccountId),
        eq(promotionCodeAssignments.livemode, input.livemode),
        inArray(
          promotionCodeAssignments.stripePromotionCodeId,
          input.promotionCodeIds,
        ),
        eq(affiliates.status, "approved"),
        lte(promotionCodeAssignments.assignedAt, input.eventCreatedAt),
        input.paidAt
          ? lte(promotionCodeAssignments.assignedAt, input.paidAt)
          : undefined,
        or(
          isNull(promotionCodeAssignments.disabledAt),
          gt(promotionCodeAssignments.disabledAt, input.eventCreatedAt),
        ),
      ),
    )
    .limit(2);
  return rows.length === 1 && rows[0] ? { ...rows[0], clickId: null } : null;
}
