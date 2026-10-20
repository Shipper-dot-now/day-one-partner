import { type Database, ledgerEntries, migrationRecords } from "@dop/db";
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
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`money:${input.workspaceId}`}, 0))`,
    );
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
    if (!original)
      throw new MigrationConflict("Opening ledger entry not found.");
    const key = `migration-reversal:${original.id}`;
    const [existing] = await tx
      .select()
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.workspaceId, input.workspaceId),
          eq(ledgerEntries.idempotencyKey, key),
        ),
      );
    if (existing) return { entryId: existing.id };
    const [entry] = await tx
      .insert(ledgerEntries)
      .values({
        workspaceId: input.workspaceId,
        affiliateId: original.affiliateId,
        kind: "opening_balance",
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
