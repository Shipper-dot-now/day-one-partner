import { type Database, promotionCodeAssignments } from "@dop/db";
import { seedProgram } from "./fixtures.ts";

export const PROMOTION_ASSIGNED_AT = new Date(1_780_000_000_000);
export async function seedPromotionProgram(db: Database) {
  const seeded = await seedProgram(db, {
    program: { commissionDuration: "lifetime" },
  });
  const [assignment] = await db
    .insert(promotionCodeAssignments)
    .values({
      workspaceId: seeded.workspaceId,
      programId: seeded.program.id,
      affiliateId: seeded.affiliate.id,
      stripeAccountId: "acct_merchant",
      livemode: false,
      stripePromotionCodeId: "promo_ada",
      code: "ADA20",
      assignedAt: PROMOTION_ASSIGNED_AT,
    })
    .returning();
  if (!assignment) throw new Error("missing assignment");
  return { ...seeded, assignment };
}
