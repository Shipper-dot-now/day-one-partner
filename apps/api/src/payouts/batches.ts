import { money, payableAmount } from "@dop/core";
import {
  affiliates,
  type Database,
  type Executor,
  isReady,
  lockWorkspaceMoney,
  migrationPayoutHold,
  type Payout,
  payables,
  payoutBatches,
  payouts,
  user,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { PayoutBatchJson, PayoutJson } from "./json.ts";

export type CreateResult =
  | { ok: true; batchId: string }
  | { ok: false; reason: "nothing_to_pay" | "migration_payout_hold" };

/**
 * Puts everyone who's owed money and has said where to be paid into a new
 * payout batch, one payout per currency. The money stays on their balance
 * (reserved, so it can't be paid twice) until the company marks it paid.
 */
export function createPayoutBatch(
  db: Database,
  input: { workspaceId: string; livemode: boolean; userId: string; now: Date },
): Promise<CreateResult> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    if (await migrationPayoutHold(tx, input))
      return { ok: false, reason: "migration_payout_hold" };
    const ready = (await payables(tx, input))
      .filter(isReady)
      .flatMap((payable) => {
        const method = payable.profile?.method ?? "";
        const { amount } = payableAmount(
          method,
          money(payable.balance.due, payable.balance.currency),
        );
        return amount > 0n ? [{ ...payable, amount }] : [];
      });
    if (ready.length === 0) return { ok: false, reason: "nothing_to_pay" };

    const [batch] = await tx
      .insert(payoutBatches)
      .values({
        workspaceId: input.workspaceId,
        livemode: input.livemode,
        createdByUserId: input.userId,
        createdAt: input.now,
      })
      .returning({ id: payoutBatches.id });
    if (!batch) throw new Error("payout batch not created");
    await tx.insert(payouts).values(
      ready.map(({ balance, profile, amount }) => {
        if (!profile) throw new Error("ready payables have a profile");
        return {
          workspaceId: input.workspaceId,
          batchId: batch.id,
          affiliateId: balance.affiliateId,
          livemode: input.livemode,
          amount,
          currency: balance.currency,
          method: profile.method,
          recipientEmail: profile.email,
          recipientName: profile.accountName,
          createdAt: input.now,
        };
      }),
    );
    return { ok: true, batchId: batch.id };
  });
}

const creator = alias(user, "creator");

/** The workspace's payout batches, newest first, with their payouts. */
export async function listPayoutBatches(
  db: Executor,
  input: {
    workspaceId: string;
    livemode: boolean;
    batchId?: string;
    limit: number;
  },
): Promise<z.infer<typeof PayoutBatchJson>[]> {
  const batches = await db
    .select({ batch: payoutBatches, createdBy: creator.name })
    .from(payoutBatches)
    .leftJoin(creator, eq(creator.id, payoutBatches.createdByUserId))
    .where(
      and(
        eq(payoutBatches.workspaceId, input.workspaceId),
        eq(payoutBatches.livemode, input.livemode),
        input.batchId ? eq(payoutBatches.id, input.batchId) : undefined,
      ),
    )
    .orderBy(desc(payoutBatches.createdAt), desc(payoutBatches.id))
    .limit(input.limit);
  if (batches.length === 0) return [];
  const rows = await db
    .select({ payout: payouts, name: user.name, email: user.email })
    .from(payouts)
    .innerJoin(affiliates, eq(affiliates.id, payouts.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(
      inArray(
        payouts.batchId,
        batches.map(({ batch }) => batch.id),
      ),
    )
    .orderBy(payouts.currency, user.name, payouts.id);
  return batches.map(({ batch, createdBy }) => {
    const own = rows.filter((row) => row.payout.batchId === batch.id);
    return {
      id: batch.id,
      createdAt: batch.createdAt.toISOString(),
      createdBy,
      status: own.some((row) => row.payout.status === "pending")
        ? "open"
        : "done",
      currencies: [
        ...new Set(
          own
            .filter((row) => row.payout.status !== "cancelled")
            .map((row) => row.payout.currency),
        ),
      ],
      payouts: own.map((row) => payoutToJson(row.payout, row)),
    };
  });
}

function payoutToJson(
  payout: Payout,
  affiliate: { name: string; email: string },
): z.infer<typeof PayoutJson> {
  return {
    id: payout.id,
    affiliate: {
      id: payout.affiliateId,
      name: affiliate.name,
      email: affiliate.email,
    },
    amount: { amount: payout.amount.toString(), currency: payout.currency },
    method: payout.method,
    recipientEmail: payout.recipientEmail,
    recipientName: payout.recipientName,
    status: payout.status,
    paidAt: payout.paidAt?.toISOString() ?? null,
    cancelledAt: payout.cancelledAt?.toISOString() ?? null,
    returnedAt: payout.returnedAt?.toISOString() ?? null,
  };
}
