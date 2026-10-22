import {
  type Executor,
  isUniqueViolation,
  type MigrationImport,
  migrationImportRows,
  migrationUploadRows,
  migrationUploads,
} from "@dop/db";
import { and, asc, eq, gte } from "drizzle-orm";
import { firstPromoterParameter } from "./firstpromoter-links.ts";
import type { MigrationInput } from "./json.ts";
import { prepareBackgroundRow } from "./prepare-background-row.ts";
import { countRow } from "./progress.ts";
import { MigrationConflict } from "./records.ts";

export const IMPORT_BATCH_SIZE = 50;
export function configurationInput(item: MigrationImport): MigrationInput {
  const { source, sourceAccount, programId, livemode, cutoverAt } =
    item.configuration;
  return {
    source,
    sourceAccount,
    programId,
    livemode,
    cutoverAt,
    promoters: [],
    customers: [],
    balances: [],
  };
}
export async function previewBatch(
  tx: Executor,
  item: MigrationImport,
  signal: AbortSignal,
) {
  const page = await nextUploadRows(tx, item);
  if (!page.length)
    throw new MigrationConflict(
      "Some staged records are missing. Upload the file again before importing.",
    );
  const summary = structuredClone(item.summary);
  for (const row of page) {
    signal.throwIfAborted();
    const rawInput = {
      source: item.configuration.source,
      kind: row.kind,
      mapping: item.configuration.mapping[row.kind] ?? {},
      row: row.data,
      index: row.position,
    };
    const { normalized, skipped } = await prepareBackgroundRow(
      {
        tx,
        workspaceId: item.workspaceId,
        importId: item.id,
        input: configurationInput(item),
      },
      rawInput,
      item.configuration.customerImportMode === "profiles",
    );
    try {
      await tx.insert(migrationImportRows).values({
        workspaceId: item.workspaceId,
        importId: item.id,
        position: item.processedRecords + row.offset,
        kind: normalized.kind,
        externalId: normalized.data.id,
        data: normalized.data,
      });
    } catch (error) {
      if (isUniqueViolation(error, "migration_import_rows_source"))
        throw new MigrationConflict(
          `Duplicate ${row.kind} source ID ${normalized.data.id}. Keep one source record for each ID.`,
        );
      throw error;
    }
    countRow(summary, normalized, skipped);
    if (
      item.configuration.source === "firstpromoter" &&
      typeof row.data.default_referral_link === "string"
    ) {
      summary.trackingParameters = [
        ...new Set([
          ...(summary.trackingParameters ?? []),
          firstPromoterParameter(row.data.default_referral_link),
        ]),
      ];
      if (summary.trackingParameters.length > 1)
        throw new MigrationConflict(
          "Separate FirstPromoter campaigns with different referral parameters before importing.",
        );
    }
  }
  return { summary, count: page.length };
}
async function nextUploadRows(tx: Executor, item: MigrationImport) {
  let base = 0;
  for (const kind of ["promoters", "customers", "balances"] as const) {
    const uploadId = item.uploads[kind];
    if (!uploadId) continue;
    const [upload] = await tx
      .select({ records: migrationUploads.records })
      .from(migrationUploads)
      .where(
        and(
          eq(migrationUploads.workspaceId, item.workspaceId),
          eq(migrationUploads.id, uploadId),
        ),
      );
    if (!upload)
      throw new MigrationConflict("Source upload is no longer available.");
    if (item.processedRecords < base + upload.records) {
      const rows = await tx
        .select()
        .from(migrationUploadRows)
        .where(
          and(
            eq(migrationUploadRows.workspaceId, item.workspaceId),
            eq(migrationUploadRows.uploadId, uploadId),
            gte(migrationUploadRows.position, item.processedRecords - base),
          ),
        )
        .orderBy(asc(migrationUploadRows.position))
        .limit(IMPORT_BATCH_SIZE);
      const start = item.processedRecords - base;
      if (
        rows.length !== Math.min(IMPORT_BATCH_SIZE, upload.records - start) ||
        rows.some((row, offset) => row.position !== start + offset)
      )
        throw new MigrationConflict(
          "Some staged records are missing. Upload the file again before importing.",
        );
      return rows.map((row, offset) => ({ ...row, kind, offset }));
    }
    base += upload.records;
  }
  return [];
}
