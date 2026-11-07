import {
  type Database,
  type Executor,
  ledgerEntries,
  lockWorkspaceMoney,
  migrationRecords,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { fingerprint, MigrationConflict } from "./records.ts";

export function reverseImportedBalance(
  db: Database,
  input: {
    workspaceId: string;
    recordId: string;
    userId: string;
    reason: string;
  },
) {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    const [record] = await tx
      .select()
      .from(migrationRecords)
      .where(
        and(
          eq(migrationRecords.id, input.recordId),
          eq(migrationRecords.workspaceId, input.workspaceId),
          eq(migrationRecords.kind, "balance"),
        ),
      );
    if (!record)
      throw new MigrationConflict(
        "Imported balance not found in this workspace.",
      );
    const reversed = await reversalOf(tx, record);
    if (reversed) return { entryId: reversed };
    const [release] = await tx
      .select({ targetId: migrationRecords.targetId })
      .from(migrationRecords)
      .where(
        and(
          eq(migrationRecords.workspaceId, input.workspaceId),
          eq(migrationRecords.externalId, record.id),
          eq(migrationRecords.kind, "balance_release"),
        ),
      );
    const [original] = await tx
      .select()
      .from(ledgerEntries)
      .where(
        and(
          sql`${ledgerEntries.id}::text = ${release?.targetId ?? record.targetId}`,
          eq(ledgerEntries.workspaceId, input.workspaceId),
          eq(ledgerEntries.kind, "opening_balance"),
        ),
      );
    if (!original)
      throw new MigrationConflict("Opening ledger entry not found.");
    // Recorded with the reversal record below, which reversalOf finds.
    const key = `migration-reversal:${original.id}`;
    const [entry] = await tx
      .insert(ledgerEntries)
      .values({
        workspaceId: input.workspaceId,
        livemode: original.livemode,
        affiliateId: original.affiliateId,
        kind: "opening_balance",
        openingBalanceHeld: original.openingBalanceHeld,
        // Nets in the same part of the balance (pending until the same date).
        openingBalanceDueAt: original.openingBalanceDueAt,
        amount: -original.amount,
        currency: original.currency,
        idempotencyKey: key,
        stripeObjectId: original.id,
      })
      .returning({ id: ledgerEntries.id });
    if (!entry) throw new MigrationConflict("Could not record reversal.");
    await tx.insert(migrationRecords).values({
      workspaceId: input.workspaceId,
      source: record.source,
      sourceAccount: record.sourceAccount,
      livemode: record.livemode,
      kind: "balance_reversal",
      note: input.reason,
      createdByUserId: input.userId,
      externalId: record.id,
      targetId: entry.id,
      fingerprint: fingerprint({
        userId: input.userId,
        reason: input.reason,
        reversed: original.id,
      }),
    });
    return { entryId: entry.id };
  });
}

/** A balance reversed already, by hand or when the balances were updated. */
async function reversalOf(
  tx: Executor,
  record: { id: string; workspaceId: string },
) {
  const [reversal] = await tx
    .select({ targetId: migrationRecords.targetId })
    .from(migrationRecords)
    .where(
      and(
        eq(migrationRecords.workspaceId, record.workspaceId),
        eq(migrationRecords.externalId, record.id),
        eq(migrationRecords.kind, "balance_reversal"),
      ),
    );
  return reversal?.targetId;
}
