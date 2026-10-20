import {
  affiliates,
  commissions,
  ledgerEntries,
  programs,
  referrals,
} from "@dop/db";
import { eq } from "drizzle-orm";
import type { TestApp } from "./harness.ts";

const DAY = 86_400_000;

/**
 * Commissions as the worker records them, for one workspace's first
 * affiliate: earned entries, plus any refunds, at a chosen age.
 */
export async function seedCommission(
  t: TestApp,
  input: {
    workspaceId: string;
    amount: bigint;
    paidDaysAgo: number;
    review?: "clear" | "held";
    refunded?: bigint;
    currency?: string;
  },
) {
  const { db } = t.deps;
  const [program] = await db
    .select()
    .from(programs)
    .where(eq(programs.workspaceId, input.workspaceId));
  const [affiliate] = await db
    .select()
    .from(affiliates)
    .where(eq(affiliates.workspaceId, input.workspaceId));
  if (!program || !affiliate)
    throw new Error("seed a program and affiliate first");
  const customer = `cus_${crypto.randomUUID()}`;
  const [referral] = await db
    .insert(referrals)
    .values({
      workspaceId: input.workspaceId,
      programId: program.id,
      affiliateId: affiliate.id,
      livemode: false,
      stripeCustomerId: customer,
      source: "checkout",
    })
    .returning();
  if (!referral) throw new Error("no referral");
  const paidAt = new Date(Date.now() - input.paidDaysAgo * DAY);
  const currency = input.currency ?? "USD";
  const [commission] = await db
    .insert(commissions)
    .values({
      workspaceId: input.workspaceId,
      programId: program.id,
      affiliateId: affiliate.id,
      referralId: referral.id,
      livemode: false,
      stripeInvoiceId: `in_${crypto.randomUUID()}`,
      stripeCustomerId: customer,
      paidAmount: input.amount * 5n,
      baseAmount: input.amount * 5n,
      saleCurrency: currency,
      amount: input.amount,
      currency,
      rule: {},
      paidAt,
      dueAt: new Date(paidAt.getTime() + 30 * DAY),
      review: input.review ?? "clear",
      reviewReason:
        input.review === "held"
          ? "The customer's email is the affiliate's own."
          : null,
    })
    .returning();
  if (!commission) throw new Error("no commission");
  const entry = {
    workspaceId: input.workspaceId,
    livemode: false,
    affiliateId: affiliate.id,
    commissionId: commission.id,
    currency,
  };
  await db.insert(ledgerEntries).values({
    ...entry,
    kind: "earned",
    amount: input.amount,
    idempotencyKey: `earned:${commission.id}`,
  });
  if (input.refunded) {
    await db.insert(ledgerEntries).values({
      ...entry,
      kind: "refund",
      amount: -input.refunded,
      idempotencyKey: `refund:${commission.id}`,
    });
  }
  return commission;
}
