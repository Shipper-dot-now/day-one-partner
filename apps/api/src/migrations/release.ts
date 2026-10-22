import {
  type Database,
  type Executor,
  type LedgerEntry,
  ledgerEntries,
  lockWorkspaceMoney,
  migrationRecords,
} from "@dop/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { fingerprint, MigrationConflict } from "./records.ts";

export function releaseImportedBalance(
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
    const [original] = await tx
      .select()
      .from(ledgerEntries)
      .where(
        and(
          sql`${ledgerEntries.id}::text = ${record.targetId}`,
          eq(ledgerEntries.workspaceId, input.workspaceId),
          eq(ledgerEntries.kind, "opening_balance"),
        ),
      );
    if (!original?.openingBalanceHeld || original.amount <= 0n)
      throw new MigrationConflict(
        "Only a positive held opening balance can be released.",
      );
    const corrections = await tx
      .select()
      .from(migrationRecords)
      .where(
        and(
          eq(migrationRecords.workspaceId, input.workspaceId),
          eq(migrationRecords.externalId, record.id),
          inArray(migrationRecords.kind, [
            "balance_release",
            "balance_reversal",
          ]),
        ),
      );
    if (corrections.some((r) => r.kind === "balance_reversal"))
      throw new MigrationConflict("This opening balance was reversed.");
    const existing = corrections.find((r) => r.kind === "balance_release");
    if (existing) return { entryId: existing.targetId };
    const due = await moveHeldBalance(tx, original);
    await tx.insert(migrationRecords).values({
      workspaceId: input.workspaceId,
      source: record.source,
      sourceAccount: record.sourceAccount,
      livemode: record.livemode,
      kind: "balance_release",
      note: input.reason,
      createdByUserId: input.userId,
      externalId: record.id,
      targetId: due.id,
      fingerprint: fingerprint({
        userId: input.userId,
        reason: input.reason,
        released: original.id,
      }),
    });
    return { entryId: due.id };
  });
}

async function moveHeldBalance(tx: Executor, original: LedgerEntry) {
  await tx.insert(ledgerEntries).values({
    workspaceId: original.workspaceId,
    livemode: original.livemode,
    affiliateId: original.affiliateId,
    kind: "opening_balance",
    openingBalanceHeld: true,
    amount: -original.amount,
    currency: original.currency,
    idempotencyKey: `migration-release-held:${original.id}`,
    stripeObjectId: original.id,
  });
  const [due] = await tx
    .insert(ledgerEntries)
    .values({
      workspaceId: original.workspaceId,
      livemode: original.livemode,
      affiliateId: original.affiliateId,
      kind: "opening_balance",
      amount: original.amount,
      currency: original.currency,
      idempotencyKey: `migration-release-due:${original.id}`,
      stripeObjectId: original.id,
    })
    .returning({ id: ledgerEntries.id });
  if (!due) throw new MigrationConflict("Could not record balance release.");
  return due;
}
