import { type Executor, ledgerBalances } from "@dop/db";

type Owed = {
  id: string;
  affiliateId: string;
  currency: string;
  amount: bigint;
};

/**
 * The payouts that now pay more than their promoter is owed: a refund,
 * dispute or adjustment came in after the batch was made. A payout counts
 * against the balance only once it's paid, and a promoter has at most one
 * open payout per currency, so each is checked against the whole balance.
 * Call it under the workspace's money lock.
 */
export async function overpaying<T extends Owed>(
  tx: Executor,
  input: { workspaceId: string; livemode: boolean; payouts: T[]; now: Date },
): Promise<T[]> {
  if (!input.payouts.length) return [];
  const balances = await ledgerBalances(tx, {
    workspaceId: input.workspaceId,
    livemode: input.livemode,
    affiliateIds: [...new Set(input.payouts.map((p) => p.affiliateId))],
    now: input.now,
  });
  const due = new Map(
    balances.map((b) => [`${b.affiliateId}:${b.currency}`, b.due]),
  );
  return input.payouts.filter(
    (p) => p.amount > (due.get(`${p.affiliateId}:${p.currency}`) ?? 0n),
  );
}

/** What the company is told about a payout that now pays too much. */
export const overpayingProblem = (recipientEmail: string) =>
  `The payout for ${recipientEmail} is more than they're owed now (a refund or change came in after the batch was made). Cancel it and create a new batch.`;
