import {
  commissions,
  type Executor,
  ledgerEntries,
  lockWorkspaceMoney,
  type PaymentProvider,
} from "@dop/db";
import { emitCommissionEvent } from "@dop/queue";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { reversedShare } from "./displaced-rate.ts";
import {
  addEntry,
  adjustedSince,
  commissionTotals,
  findEntry,
} from "./ledger.ts";
import { supersededKey } from "./payment-order.ts";

type Dispute = {
  objectId: string;
  /** How much is still withdrawn on this dispute, in sale currency. */
  withdrawn: bigint;
  providerEventId: string;
};

type PaymentScope = {
  workspaceId: string;
  livemode: boolean;
  provider: PaymentProvider;
  paymentId: string;
};

async function disputeState(db: Executor, input: PaymentScope) {
  await lockWorkspaceMoney(db, input.workspaceId);
  const [row] = await db
    .select()
    .from(commissions)
    .where(
      and(
        eq(commissions.workspaceId, input.workspaceId),
        eq(commissions.livemode, input.livemode),
        eq(commissions.provider, input.provider),
        eq(commissions.providerPaymentId, input.paymentId),
        isNull(commissions.reassignedAt),
      ),
    )
    .for("update");
  if (
    !row ||
    row.review === "rejected" ||
    (await findEntry(db, row.workspaceId, supersededKey(row.id)))
  )
    return;
  const entries = await db
    .select({
      id: ledgerEntries.stripeObjectId,
      entryId: ledgerEntries.id,
      key: ledgerEntries.idempotencyKey,
      amount: ledgerEntries.stripeAmount,
    })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.commissionId, row.id),
        inArray(ledgerEntries.kind, ["dispute", "dispute_reinstated"]),
      ),
    );
  return { row, entries };
}

type State = NonNullable<Awaited<ReturnType<typeof disputeState>>>;

async function difference(
  db: Executor,
  { row, entries }: State,
  dispute: Pick<Dispute, "objectId" | "withdrawn">,
) {
  const prior = entries.filter((entry) => entry.id === dispute.objectId);
  const current = prior.reduce((sum, e) => sum + (e.amount ?? 0n), 0n);
  const delta = dispute.withdrawn - current;
  if (!delta) {
    // Older restorations could return a refund's share even when the
    // provider amounts already balance. Preserve later hand adjustments.
    const legacy = prior.find((e) =>
      e.key.startsWith(`${row.provider}:dispute_reinstated:`),
    );
    if (!legacy || (await adjustedSince(db, row.id, legacy.entryId))) return;
  }
  const totals = await commissionTotals(db, row.id);
  const amount =
    totals.reversed -
    reversedShare(row, totals.adjustments, totals.takenBack + delta);
  if (!amount && !delta) return;
  return { amount, delta, count: prior.length };
}

export async function disputeNeedsRepair(
  db: Executor,
  input: PaymentScope,
  dispute: Pick<Dispute, "objectId" | "withdrawn">,
) {
  const state = await disputeState(db, input);
  return Boolean(state && (await difference(db, state, dispute)));
}

/** A changed pairing or outcome can reopen a previously restored dispute.
 * Compare against all its signed entries, including older restorations. */
export async function settleProviderDisputes(
  db: Executor,
  input: PaymentScope & { disputes: Dispute[] },
) {
  const state = await disputeState(db, input);
  if (!state) return;
  const { row } = state;
  for (const dispute of input.disputes) {
    const change = await difference(db, state, dispute);
    // The ordinary take-back records the original debit when its job runs.
    if (!change?.count) continue;
    const { amount, delta, count } = change;
    const debit = delta > 0n || (delta === 0n && amount < 0n);
    // Each transition extends the append-only history under the money lock.
    const added = await addEntry(db, {
      workspaceId: row.workspaceId,
      livemode: row.livemode,
      affiliateId: row.affiliateId,
      commissionId: row.id,
      currency: row.currency,
      amount,
      kind: debit ? "dispute" : "dispute_reinstated",
      stripeAmount: delta || null,
      stripeObjectId: dispute.objectId,
      idempotencyKey: `dispute-state:${row.id}:${dispute.objectId}:${count}`,
      providerEventId: dispute.providerEventId,
    });
    if (added)
      await emitCommissionEvent(db, {
        type: "commission.updated",
        change: debit ? "disputed" : "dispute_reinstated",
        commission: row,
      });
  }
}
