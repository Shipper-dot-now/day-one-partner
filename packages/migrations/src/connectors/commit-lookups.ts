import {
  type Executor,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationRecords,
  migrationConnectorRecords as records,
} from "@dop/db";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import type { ImportContext } from "../records.ts";
import { importContext } from "./context.ts";
import { storedPayoutMethod } from "./payout-methods.ts";

/**
 * What a batch of records needs looked up, read once for the batch rather
 * than once per record: each program's destination (still checked every
 * batch), the promoters' links and payout details, and which of them a
 * previous import holds under another account label.
 */
export async function batchLookups(
  tx: Executor,
  item: MigrationConnector,
  rows: MigrationConnectorRecord[],
) {
  const ids = rows.flatMap((row) =>
    row.data.kind === "promoter" ? [row.externalId] : [],
  );
  const links = new Map<string, MigrationConnectorRecord["data"][]>();
  const payouts = new Map<string, MigrationConnectorRecord["data"]>();
  const elsewhere = new Set<string>();
  if (ids.length) {
    for (const link of await linksOf(tx, item, ids)) {
      const key = `${link.programKey}:${link.promoterId}`;
      links.set(key, [...(links.get(key) ?? []), link.data]);
    }
    for (const payout of await payoutsOf(tx, item, ids))
      payouts.set(
        payout.externalId.replace(/^payout-method:/, ""),
        payout.data,
      );
    for (const legacy of await importedElsewhere(tx, item, ids))
      elsewhere.add(legacy.externalId);
  }
  const contexts = new Map<string, Promise<ImportContext>>();
  return {
    /** The program's import context, on this record's transaction. */
    async context(recordTx: Executor, programKey: string) {
      let context = contexts.get(programKey);
      if (!context) {
        context = importContext(recordTx, item, programKey);
        contexts.set(programKey, context);
      }
      return { ...(await context), tx: recordTx };
    },
    linksOf: (row: MigrationConnectorRecord) =>
      links.get(`${row.programKey}:${row.externalId}`) ?? [],
    payoutOf: (promoterId: string) => {
      const data = payouts.get(promoterId);
      return data ? storedPayoutMethod(data) : undefined;
    },
    importedElsewhere: (promoterId: string) => elsewhere.has(promoterId),
  };
}
export type BatchLookups = Awaited<ReturnType<typeof batchLookups>>;

function linksOf(tx: Executor, item: MigrationConnector, ids: string[]) {
  const promoterId = sql<string>`${records.data}->>'promoterId'`;
  return tx
    .select({ programKey: records.programKey, promoterId, data: records.data })
    .from(records)
    .where(
      and(
        eq(records.connectorId, item.id),
        eq(records.kind, "link"),
        inArray(promoterId, ids),
      ),
    );
}

function payoutsOf(tx: Executor, item: MigrationConnector, ids: string[]) {
  return tx
    .select({ externalId: records.externalId, data: records.data })
    .from(records)
    .where(
      and(
        eq(records.connectorId, item.id),
        eq(records.kind, "configuration"),
        inArray(
          records.externalId,
          ids.map((id) => `payout-method:${id}`),
        ),
      ),
    );
}

/** Promoters a previous import holds under another account label. */
function importedElsewhere(
  tx: Executor,
  item: MigrationConnector,
  ids: string[],
) {
  return tx
    .select({ externalId: migrationRecords.externalId })
    .from(migrationRecords)
    .where(
      and(
        eq(migrationRecords.workspaceId, item.workspaceId),
        eq(migrationRecords.source, item.source),
        eq(migrationRecords.kind, "promoter"),
        eq(migrationRecords.livemode, item.livemode),
        ne(migrationRecords.sourceAccount, item.sourceAccount ?? ""),
        inArray(migrationRecords.externalId, ids),
      ),
    );
}
