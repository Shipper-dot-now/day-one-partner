import {
  affiliates,
  commissions,
  createDb,
  ledgerEntries,
  user,
} from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { seedCommissions } from "./seed.ts";

export async function seedCommissionHistory(
  workspaceId: string,
  programId: string,
) {
  const { db, close } = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const userId = crypto.randomUUID();
    await db.insert(user).values({
      id: userId,
      name: "History Partner",
      email: `${userId}@history.test`,
    });
    await db
      .insert(affiliates)
      .values({ workspaceId, programId, userId, status: "approved" });
    await seedCommissions(workspaceId, [
      { amount: 1800n, paidDaysAgo: 2, held: true },
    ]);
    const [commission] = await db
      .select()
      .from(commissions)
      .where(eq(commissions.workspaceId, workspaceId));
    if (!commission) throw new Error("No commission");
    await db
      .update(commissions)
      .set({
        paidAmount: 9900n,
        baseAmount: 9000n,
        rule: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "lifetime" },
        },
      })
      .where(eq(commissions.id, commission.id));
    await db.insert(ledgerEntries).values({
      workspaceId,
      affiliateId: commission.affiliateId,
      commissionId: commission.id,
      livemode: false,
      kind: "refund",
      amount: -450n,
      currency: "USD",
      stripeAmount: 2250n,
      stripeObjectId: "re_history_partial",
      idempotencyKey: `refund:${commission.id}`,
    });
    return commission.id;
  } finally {
    await close();
  }
}
