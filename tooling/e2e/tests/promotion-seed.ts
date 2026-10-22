import {
  affiliates,
  createDb,
  programs,
  promotionCodeAssignments,
  user,
} from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { eq } from "drizzle-orm";

/** An approved affiliate and an existing code; Stripe network reads have API integration coverage. */
export async function seedPromotionCode(
  workspaceId: string,
  ownerEmail: string,
) {
  const { db, close } = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const [owner] = await db
      .select()
      .from(user)
      .where(eq(user.email, ownerEmail));
    if (!owner) throw new Error("missing owner");
    const [program] = await db
      .insert(programs)
      .values({
        workspaceId,
        name: "Partners",
        slug: `code-${crypto.randomUUID()}`,
        websiteUrl: "https://example.com",
        commissionType: "percentage",
        commissionBasisPoints: 2000,
      })
      .returning();
    if (!program) throw new Error("missing program");
    const [affiliate] = await db
      .insert(affiliates)
      .values({
        workspaceId,
        programId: program.id,
        userId: owner.id,
        status: "approved",
      })
      .returning();
    if (!affiliate) throw new Error("missing affiliate");
    await db.insert(promotionCodeAssignments).values({
      workspaceId,
      programId: program.id,
      affiliateId: affiliate.id,
      stripeAccountId: "acct_e2e",
      livemode: false,
      stripePromotionCodeId: "promo_e2e",
      code: "WELCOME20",
    });
  } finally {
    await close();
  }
}
