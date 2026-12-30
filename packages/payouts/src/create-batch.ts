import { money, payableAmount } from "@dop/core";
import {
  type Database,
  isReady,
  lockWorkspaceMoney,
  migrationPayoutHold,
  payables,
  payoutBatches,
  payoutGroups,
  payouts,
} from "@dop/db";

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
  input: {
    workspaceId: string;
    livemode: boolean;
    /** Null for a batch the payout schedule created. */
    userId: string | null;
    now: Date;
    /** The currencies managed payouts pay; none where it isn't offered. */
    managedCurrencies?: readonly string[];
  },
): Promise<CreateResult> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    if (await migrationPayoutHold(tx, input))
      return { ok: false, reason: "migration_payout_hold" };
    const ready = (await payables(tx, input))
      .filter(isReady)
      .flatMap((payable) => {
        const method = payable.managed
          ? "managed"
          : (payable.profile?.method ?? "");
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
    for (const group of payoutGroups(ready)) {
      await tx.insert(payouts).values(
        group.map(({ balance, profile, amount, managed, affiliate }) => {
          const recipient = managed
            ? {
                method: "managed" as const,
                recipientEmail: affiliate.email,
                recipientName: profile?.accountName ?? affiliate.name,
              }
            : profile && {
                method: profile.method,
                recipientEmail: profile.email,
                recipientName: profile.accountName,
              };
          if (!recipient) throw new Error("ready payables have a recipient");
          return {
            workspaceId: input.workspaceId,
            batchId: batch.id,
            affiliateId: balance.affiliateId,
            livemode: input.livemode,
            amount,
            currency: balance.currency,
            ...recipient,
            createdAt: input.now,
          };
        }),
      );
    }
    return { ok: true, batchId: batch.id };
  });
}
