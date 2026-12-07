import {
  type Database,
  lockWorkspaceMoney,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  type Transaction,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { MigrationConflict } from "../records.ts";
import { type BatchLookups, batchLookups } from "./commit-lookups.ts";
import { commitSourceRecord } from "./commit-records.ts";
import { addLaterCodes } from "./later-codes.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";

/**
 * Records imported per step, in one transaction. Their lookups are shared
 * across the batch, so a bigger batch means fewer round trips per record.
 */
const BATCH = 50;

const kinds = {
  programs: "program",
  promoters: "promoter",
  customers: "customer",
} as const;
const nextPhase = {
  programs: "promoters",
  promoters: "codes",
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
      .limit(BATCH);
    const lookups = await batchLookups(tx, item, rows);
    const done: string[] = [];
    for (const row of rows)
      if (await commitOne(tx, { item, row, lookups })) done.push(row.id);
    await addLaterCodes(tx, current, { rows, lookups });
    if (done.length)
      await tx
        .update(migrationConnectorRecords)
        .set({ processed: true })
        .where(
          and(
            inArray(migrationConnectorRecords.id, done),
            eq(migrationConnectorRecords.workspaceId, item.workspaceId),
          ),
        );
    await enqueueConnector(
      { tx, boss: deps.boss },
      current,
      rows.length
        ? { cursor: rows.at(-1)?.id ?? null }
        : { phase: nextPhase[phase], cursor: null },
    );
  });
}

/** Imports one record in its own savepoint; whether it's now processed. */
async function commitOne(
  tx: Transaction,
  input: {
    item: MigrationConnector;
    row: MigrationConnectorRecord;
    lookups: BatchLookups;
  },
) {
  const { item, row, lookups } = input;
  if (row.processed) return false;
  try {
    await tx.transaction(async (savepoint) =>
      commitSourceRecord(savepoint, item, row, lookups),
    );
    // Programs are mapped, not marked; promoters and customers are.
    return row.data.kind !== "program";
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
    return false;
  }
}
