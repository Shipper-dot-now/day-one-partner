import {
  type Executor,
  lockWorkspaceMoney,
  type MigrationImport,
  member,
  migrationImportRows,
} from "@dop/db";
import { and, asc, eq, gte } from "drizzle-orm";
import { importBalance, uploadedBalance } from "./balances.ts";
import { importCustomerProfile } from "./customer-records.ts";
import { importCustomer } from "./customers.ts";
import { ImportBalance, ImportCustomer, ImportPromoter } from "./json.ts";
import type { NormalizedRow } from "./normalize.ts";
import { countRow, emptySummary } from "./progress.ts";
import { importPromoter } from "./promoters.ts";
import { MigrationApprovalRequired, MigrationConflict } from "./records.ts";
import { validateBatch } from "./run.ts";
import { SourceCustomer } from "./source-customers.ts";
import { configurationInput, IMPORT_BATCH_SIZE } from "./worker-preview.ts";

export async function commitBatch(
  tx: Executor,
  item: MigrationImport,
  signal: AbortSignal,
) {
  const [authority] = await tx
    .select({ role: member.role })
    .from(member)
    .where(
      and(
        eq(member.organizationId, item.workspaceId),
        eq(member.userId, item.approvedByUserId ?? ""),
      ),
    );
  if (!authority || !["owner", "admin"].includes(authority.role))
    throw new MigrationApprovalRequired(
      "An owner or admin must approve this import again before it can continue.",
    );
  await lockWorkspaceMoney(tx, item.workspaceId);
  const rows = await tx
    .select()
    .from(migrationImportRows)
    .where(
      and(
        eq(migrationImportRows.workspaceId, item.workspaceId),
        eq(migrationImportRows.importId, item.id),
        gte(migrationImportRows.position, item.committedRecords),
      ),
    )
    .orderBy(asc(migrationImportRows.position))
    .limit(IMPORT_BATCH_SIZE);
  if (
    rows.length !==
      Math.min(IMPORT_BATCH_SIZE, item.totalRecords - item.committedRecords) ||
    rows.some((row, offset) => row.position !== item.committedRecords + offset)
  )
    throw new MigrationConflict(
      "Prepared import records are missing. Prepare a new preview.",
    );
  const summary = structuredClone(
    item.result ?? emptySummary(item.fingerprint),
  );
  const ctx = {
    tx,
    workspaceId: item.workspaceId,
    input: configurationInput(item),
  };
  for (const row of rows) {
    signal.throwIfAborted();
    if (row.kind === "customers" && "recordType" in row.data) {
      const data = SourceCustomer.parse(row.data);
      const created = await importCustomerProfile(ctx, data);
      countRow(summary, { kind: "customers", data }, !created);
      continue;
    }
    const normalized = storedRow(row);
    let created: boolean;
    if (normalized.kind === "promoters")
      created = await importPromoter(ctx, normalized.data);
    else if (normalized.kind === "customers") {
      validateBatch({ ...ctx.input, customers: [normalized.data] });
      created = await importCustomer(ctx, normalized.data);
    } else
      created = await importBalance(ctx, normalized.data, { upload: true });
    countRow(summary, normalized, !created);
  }
  signal.throwIfAborted();
  return { summary, count: rows.length };
}
function storedRow(
  row: typeof migrationImportRows.$inferSelect,
): NormalizedRow {
  if (row.kind === "promoters")
    return { kind: "promoters", data: ImportPromoter.parse(row.data) };
  if (row.kind === "customers")
    return { kind: "customers", data: ImportCustomer.parse(row.data) };
  const balance = ImportBalance.parse(row.data);
  if (balance.held === undefined)
    throw new MigrationConflict(
      "This preview did not verify balance holds. Prepare a new preview.",
    );
  return { kind: "balances", data: uploadedBalance(balance) };
}
