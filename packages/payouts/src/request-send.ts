import {
  type Database,
  type Executor,
  lockWorkspaceMoney,
  migrationPayoutHold,
  payoutAccounts,
  payouts,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { PayoutProvider } from "./accounts.ts";

export type SendRequest =
  | { ok: true; queued: number }
  | {
      ok: false;
      reason: "not_connected" | "nothing_to_send" | "migration_payout_hold";
    };

/**
 * Asks for a batch's pending payouts by `provider` to be sent through the
 * workspace's connected account: marks them as being sent (from then on
 * no file includes them, and only the provider's answer settles them) and
 * queues the send with that change. Call it in a transaction.
 */
export async function requestPayoutSend(
  tx: Executor,
  input: {
    workspaceId: string;
    livemode: boolean;
    batchId: string;
    provider: PayoutProvider;
    boss: JobQueue;
    now: Date;
  },
): Promise<SendRequest> {
  await lockWorkspaceMoney(tx, input.workspaceId);
  if (await migrationPayoutHold(tx, input))
    return { ok: false, reason: "migration_payout_hold" };
  const [account] = await tx
    .select({ id: payoutAccounts.id })
    .from(payoutAccounts)
    .where(
      and(
        eq(payoutAccounts.workspaceId, input.workspaceId),
        eq(payoutAccounts.provider, input.provider),
        eq(payoutAccounts.livemode, input.livemode),
        eq(payoutAccounts.status, "active"),
      ),
    );
  if (!account) return { ok: false, reason: "not_connected" };
  const queued = await tx
    .update(payouts)
    .set({
      sentVia: input.provider,
      sendRequestedAt: input.now,
      providerError: null,
    })
    .where(
      and(
        eq(payouts.workspaceId, input.workspaceId),
        eq(payouts.livemode, input.livemode),
        eq(payouts.batchId, input.batchId),
        eq(payouts.method, input.provider),
        eq(payouts.status, "pending"),
        isNull(payouts.sendRequestedAt),
      ),
    )
    .returning({ id: payouts.id });
  if (!queued.length) return { ok: false, reason: "nothing_to_send" };
  await queuePayoutSend(input.boss, {
    batchId: input.batchId,
    provider: input.provider,
    db: tx,
  });
  return { ok: true, queued: queued.length };
}

/**
 * Queues sending a batch's payouts: at most one waiting per batch and
 * provider, and never two running at once. Pass `db` to queue it with the
 * transaction that asked for it.
 */
export function queuePayoutSend(
  boss: JobQueue,
  input: { batchId: string; provider: PayoutProvider; db?: Executor },
) {
  return boss.send(
    jobs.payoutSend.name,
    { batchId: input.batchId, provider: input.provider },
    {
      singletonKey: `${input.batchId}:${input.provider}`,
      ...(input.db ? { db: transactionDb(input.db) } : {}),
    },
  );
}

/**
 * Takes payouts the provider never accepted back to the company to pay by
 * hand (its key stopped working, or it refused the whole batch), with
 * why. Nothing left the company's account, so nothing else changes.
 */
export async function releaseUnsent(
  tx: Executor,
  input: {
    workspaceId: string;
    batchId: string;
    provider: PayoutProvider;
    reason: string;
    /**
     * True when the provider said it made nothing (it refused the batch).
     * Otherwise payouts already submitted, which may have gone through,
     * stay sending with the reason, to be finished under the same key.
     */
    providerMadeNothing: boolean;
  },
): Promise<number> {
  await lockWorkspaceMoney(tx, input.workspaceId);
  const unsent = and(
    eq(payouts.workspaceId, input.workspaceId),
    eq(payouts.batchId, input.batchId),
    eq(payouts.sentVia, input.provider),
    eq(payouts.status, "pending"),
    isNull(payouts.sentAt),
  );
  const released = await tx
    .update(payouts)
    .set({ sentVia: null, sendRequestedAt: null, providerError: input.reason })
    .where(
      and(
        unsent,
        input.providerMadeNothing ? undefined : isNull(payouts.providerStatus),
      ),
    )
    .returning({ id: payouts.id });
  await tx.update(payouts).set({ providerError: input.reason }).where(unsent);
  return released.length;
}

/**
 * Marks payouts as submitted to the provider, just before they are, and
 * returns the ids to send. Under the money lock it takes only those still
 * pending and being sent, so one settled or cancelled by hand since the
 * batch was read is never handed to the provider.
 */
export function markSubmitted(
  db: Database,
  input: { workspaceId: string; payoutIds: string[] },
): Promise<string[]> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    const marked = await tx
      .update(payouts)
      .set({ providerStatus: SUBMITTED })
      .where(
        and(
          inArray(payouts.id, input.payoutIds),
          eq(payouts.workspaceId, input.workspaceId),
          eq(payouts.status, "pending"),
          isNotNull(payouts.sentVia),
          isNull(payouts.sentAt),
        ),
      )
      .returning({ id: payouts.id });
    return marked.map((row) => row.id);
  });
}

/**
 * The status of a payout handed to the provider whose answer we haven't
 * stored: it may have gone through, so it's never paid by hand.
 */
export const SUBMITTED = "SUBMITTED";
