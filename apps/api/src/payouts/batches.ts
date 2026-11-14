import {
  affiliates,
  type Executor,
  type Payout,
  payoutBatches,
  payouts,
  user,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, desc, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { PayoutBatchJson, PayoutJson } from "./json.ts";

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
    sentVia: payout.sentVia,
    sentAt: payout.sentAt?.toISOString() ?? null,
    providerStatus: payout.providerStatus,
    providerError: payout.providerError,
  };
}
