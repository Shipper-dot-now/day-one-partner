import {
  affiliates,
  commissions,
  createDb,
  ledgerEntries,
  programs,
  referrals,
} from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { eq } from "drizzle-orm";

const DAY = 86_400_000;

/**
 * Commissions as the worker records them from Stripe events, for the
 * workspace's first affiliate. The e2e suite runs no worker, so this
 * stands in for it.
 */
export async function seedCommissions(
  workspaceId: string,
  list: { amount: bigint; paidDaysAgo: number; held?: boolean }[],
) {
  const { db, close } = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const [program] = await db
      .select()
      .from(programs)
      .where(eq(programs.workspaceId, workspaceId));
    const [affiliate] = await db
      .select()
      .from(affiliates)
      .where(eq(affiliates.workspaceId, workspaceId));
    if (!program || !affiliate)
      throw new Error("seed a program and affiliate first");
    for (const [i, item] of list.entries()) {
      const customer = `cus_e2e_${crypto.randomUUID()}`;
      const [referral] = await db
        .insert(referrals)
        .values({
          workspaceId,
          programId: program.id,
          affiliateId: affiliate.id,
          livemode: false,
          stripeCustomerId: customer,
          source: "checkout",
        })
        .returning();
      if (!referral) throw new Error("no referral");
      const paidAt = new Date(Date.now() - item.paidDaysAgo * DAY);
      const [commission] = await db
        .insert(commissions)
        .values({
          workspaceId,
          programId: program.id,
          affiliateId: affiliate.id,
          referralId: referral.id,
          livemode: false,
          stripeInvoiceId: `in_e2e_${i}_${crypto.randomUUID()}`,
          stripeCustomerId: customer,
          paidAmount: item.amount * 5n,
          baseAmount: item.amount * 5n,
          saleCurrency: "USD",
          amount: item.amount,
          currency: "USD",
          rule: {},
          paidAt,
          dueAt: new Date(paidAt.getTime() + 30 * DAY),
          review: item.held ? "held" : "clear",
          reviewReason: item.held
            ? "The customer's email is the affiliate's own."
            : null,
        })
        .returning();
      if (!commission) throw new Error("no commission");
      await db.insert(ledgerEntries).values({
        workspaceId,
        livemode: false,
        affiliateId: affiliate.id,
        commissionId: commission.id,
        kind: "earned",
        amount: item.amount,
        currency: "USD",
        idempotencyKey: `earned:${commission.id}`,
      });
    }
  } finally {
    await close();
  }
}
