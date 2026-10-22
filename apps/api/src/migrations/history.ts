import {
  type Database,
  ledgerEntries,
  migrationRecords,
  migrationRuns,
} from "@dop/db";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { migrationLinks } from "./history-links.ts";
export async function migrationHistory(db: Database, workspaceId: string) {
  const runs = await db
    .select()
    .from(migrationRuns)
    .where(eq(migrationRuns.workspaceId, workspaceId))
    .orderBy(desc(migrationRuns.createdAt))
    .limit(50);
  const rows = await db
    .select({ record: migrationRecords, entry: ledgerEntries })
    .from(migrationRecords)
    .innerJoin(
      ledgerEntries,
      and(
        sql`${ledgerEntries.id}::text = ${migrationRecords.targetId}`,
        eq(ledgerEntries.workspaceId, workspaceId),
      ),
    )
    .where(
      and(
        eq(migrationRecords.workspaceId, workspaceId),
        eq(migrationRecords.kind, "balance"),
      ),
    )
    .orderBy(desc(migrationRecords.createdAt))
    .limit(500);
  const reversals = await db
    .select({
      externalId: migrationRecords.externalId,
      kind: migrationRecords.kind,
    })
    .from(migrationRecords)
    .where(
      and(
        eq(migrationRecords.workspaceId, workspaceId),
        inArray(migrationRecords.kind, ["balance_reversal", "balance_release"]),
      ),
    );
  const reversed = new Set(
    reversals
      .filter((r) => r.kind === "balance_reversal")
      .map((row) => row.externalId),
  );
  const released = new Set(
    reversals
      .filter((r) => r.kind === "balance_release")
      .map((row) => row.externalId),
  );
  return {
    runs: runs.map((row) => ({
      id: row.id,
      source: row.source,
      createdAt: row.createdAt.toISOString(),
    })),
    balances: rows.map(({ record, entry }) => ({
      recordId: record.id,
      externalId: record.externalId,
      livemode: record.livemode,
      source: record.source,
      sourceAccount: record.sourceAccount,
      amount: entry.amount.toString(),
      held: entry.openingBalanceHeld && !released.has(record.id),
      currency: entry.currency,
      reversed: reversed.has(record.id),
    })),
    links: await migrationLinks(db, workspaceId),
  };
}
