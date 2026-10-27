import {
  type Database,
  lockWorkspaceMoney,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  type Transaction,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, asc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { MigrationConflict } from "../records.ts";
import { commitSourceRecord } from "./commit-records.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";

const kinds = {
  programs: "program",
  promoters: "promoter",
  customers: "customer",
} as const;
const nextPhase = {
  programs: "promoters",
  promoters: "customers",
  customers: "balances",
} as const;
export async function commitConnectorBatch(
  deps: { db: Database; boss: JobQueue },
  item: MigrationConnector,
) {
  const phase = item.phase;
  if (!(phase === "programs" || phase === "promoters" || phase === "customers"))
    return;
  await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, item.workspaceId);
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    const rows = await tx
      .select()
      .from(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, item.id),
          eq(migrationConnectorRecords.kind, kinds[phase]),
          item.cursor
            ? gt(migrationConnectorRecords.id, item.cursor)
            : undefined,
        ),
      )
      .orderBy(asc(migrationConnectorRecords.id))
      .limit(20);
    for (const row of rows) await commitOne(tx, item, row);
    await enqueueConnector(
      { tx, boss: deps.boss },
      current,
      rows.length
        ? { cursor: rows.at(-1)?.id ?? null }
        : { phase: nextPhase[phase], cursor: null },
    );
  });
}

async function commitOne(
  tx: Transaction,
  item: MigrationConnector,
  row: MigrationConnectorRecord,
) {
  if (row.processed) return;
  try {
    await tx.transaction(async (savepoint) =>
      commitSourceRecord(savepoint, item, row),
    );
  } catch (error) {
    if (!(error instanceof MigrationConflict) && !(error instanceof z.ZodError))
      throw error;
    await tx
      .update(migrationConnectorRecords)
      .set({
        issues: [
          error instanceof MigrationConflict
            ? error.message
            : "This source record has unsupported destination fields. Its original data remains available for review.",
        ],
      })
      .where(
        and(
          eq(migrationConnectorRecords.id, row.id),
          eq(migrationConnectorRecords.workspaceId, item.workspaceId),
        ),
      );
  }
}
