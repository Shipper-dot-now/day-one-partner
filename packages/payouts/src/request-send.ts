import {
  type Database,
  type Executor,
  lockWorkspaceMoney,
  migrationPayoutHold,
  payoutAccounts,
  payouts,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import type { PayoutProvider } from "./accounts.ts";
import { overpaying, overpayingProblem } from "./stale.ts";

export type SendRequest =
  | { ok: true; queued: number }
  | {
      ok: false;
      reason: "stale_payout" | "in_payment_file";
      problems: string[];
    }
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
    /** The most payouts one send to the provider may hold. */
    maxPerSend: number;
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
  const toSend = and(
    eq(payouts.workspaceId, input.workspaceId),
    eq(payouts.livemode, input.livemode),
    eq(payouts.batchId, input.batchId),
    eq(payouts.method, input.provider),
    eq(payouts.status, "pending"),
    isNull(payouts.sendRequestedAt),
  );
  const candidates = await tx.select().from(payouts).where(toSend);
  // In a PayPal or Wise file already: the company may have paid it from
  // there, so sending it too could pay twice.
  const inFile = candidates.filter((p) => p.exportedAt !== null);
  if (inFile.length)
    return {
      ok: false,
      reason: "in_payment_file",
      problems: inFile.map((p) => inFileProblem(p.recipientEmail)),
    };
  // A refund after the batch was made: send none until it's redone, as
  // the payout files refuse to.
  const stale = await overpaying(tx, { ...input, payouts: candidates });
  if (stale.length)
    return {
      ok: false,
      reason: "stale_payout",
      problems: stale.map((p) => overpayingProblem(p.recipientEmail)),
    };
  if (!candidates.length) return { ok: false, reason: "nothing_to_send" };
  // Each payout's key is fixed now, by its place in this request, so a
  // retry after some sends went (or some came back) reuses it exactly.
  const ids = candidates.map((p) => p.id).sort();
  for (let start = 0; start < ids.length; start += input.maxPerSend) {
    const chunk = start / input.maxPerSend;
    await tx
      .update(payouts)
      .set({
        sentVia: input.provider,
        sendRequestedAt: input.now,
        sendKey: `${input.batchId}-${input.now.getTime()}${chunk ? `-${chunk}` : ""}`,
        providerError: null,
      })
      .where(
        and(
          toSend,
          inArray(payouts.id, ids.slice(start, start + input.maxPerSend)),
        ),
      );
  }
  await queuePayoutSend(input.boss, {
    batchId: input.batchId,
    provider: input.provider,
    db: tx,
  });
  return { ok: true, queued: ids.length };
}

/** What the company is told about a payout already in a payment file. */
const inFileProblem = (recipientEmail: string) =>
  `The payout for ${recipientEmail} was in a PayPal or Wise file you downloaded, so it may be paid already. If you paid it from that file, mark it paid. If not, cancel it and create a new batch to send it.`;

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
 * hand (its key stopped working, or it refused a send), with why. Nothing left the company's account, so nothing else changes.
 */
export async function releaseUnsent(
  tx: Executor,
  input: {
    workspaceId: string;
    batchId: string;
    provider: PayoutProvider;
    reason: string;
    /**
     * The payouts the provider said it made nothing for: the ones in the
     * send it refused. Every other payout already submitted, from another
     * send or an earlier try, may have gone through, so it stays sending
     * with the reason, to be finished under the same key.
     */
    madeNothingFor: string[];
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
    .set({
      sentVia: null,
      sendRequestedAt: null,
      sendKey: null,
      providerError: input.reason,
    })
    .where(
      and(
        unsent,
        input.madeNothingFor.length
          ? or(
              isNull(payouts.providerStatus),
              inArray(payouts.id, input.madeNothingFor),
            )
          : isNull(payouts.providerStatus),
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
 * batch was read is never handed to the provider. One never handed over
 * before that now pays more than is owed (a refund came in since) goes
 * back to the company instead, with why.
 */
export function markSubmitted(
  db: Database,
  input: { workspaceId: string; payoutIds: string[]; now: Date },
): Promise<string[]> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    const sendable = and(
      inArray(payouts.id, input.payoutIds),
      eq(payouts.workspaceId, input.workspaceId),
      eq(payouts.status, "pending"),
      isNotNull(payouts.sentVia),
      isNull(payouts.sentAt),
    );
    const rows = await tx.select().from(payouts).where(sendable);
    const first = rows[0];
    if (!first) return [];
    // Only ones the provider can't have yet: a retry of a submitted one
    // goes under its old key and gets the provider's original answer.
    const stale = await overpaying(tx, {
      workspaceId: input.workspaceId,
      livemode: first.livemode,
      payouts: rows.filter((row) => row.providerStatus === null),
      now: input.now,
    });
    for (const payout of stale)
      await tx
        .update(payouts)
        .set({
          sentVia: null,
          sendRequestedAt: null,
          sendKey: null,
          providerError: overpayingProblem(payout.recipientEmail),
        })
        .where(eq(payouts.id, payout.id));
    const staleIds = new Set(stale.map((payout) => payout.id));
    const ids = rows.map((row) => row.id).filter((id) => !staleIds.has(id));
    if (!ids.length) return [];
    const marked = await tx
      .update(payouts)
      .set({ providerStatus: SUBMITTED })
      .where(and(sendable, inArray(payouts.id, ids)))
      .returning({ id: payouts.id });
    return marked.map((row) => row.id);
  });
}

/**
 * The most payouts one managed send holds: each send is one charge to the
 * company, so a failed charge sends a smaller set back.
 */
export const MANAGED_SEND_MAX = 100;

/**
 * The status of a payout handed to the provider whose answer we haven't
 * stored: it may have gone through, so it's never paid by hand.
 */
export const SUBMITTED = "SUBMITTED";

/**
 * The status of a payout the provider refused on the spot when it took
 * the rest of the batch: it made nothing for it.
 */
export const REFUSED = "REFUSED";

/**
 * How long a payout handed to the provider with its answer lost is sent
 * again under its key. PayPal refuses a used key for 30 days only, so
 * well before then the retries stop and the company checks PayPal and
 * settles it by hand.
 */
export const RESEND_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/** Whether a payout handed over with its answer lost is past its retries. */
export const pastResendWindow = (
  payout: { providerStatus: string | null; sendRequestedAt: Date | null },
  now: Date,
) =>
  payout.providerStatus === SUBMITTED &&
  payout.sendRequestedAt !== null &&
  now.getTime() - payout.sendRequestedAt.getTime() > RESEND_WINDOW_MS;
