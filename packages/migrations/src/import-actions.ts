import { type Database, migrationImports } from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq } from "drizzle-orm";
import { importJson } from "./import-store.ts";
import { emptySummary } from "./progress.ts";
import { MigrationConflict } from "./records.ts";
import { MigrationNotFound, type MigrationScope } from "./upload-store.ts";

export function approveImport(
  deps: { db: Database; boss: JobQueue },
  scope: MigrationScope & { id: string },
  expected: string,
) {
  return deps.db.transaction(async (tx) => {
    const where = and(
      eq(migrationImports.id, scope.id),
      eq(migrationImports.workspaceId, scope.workspaceId),
    );
    const [item] = await tx
      .select()
      .from(migrationImports)
      .where(where)
      .for("update");
    if (!item)
      throw new MigrationNotFound("Import not found in this workspace.");
    if (item.fingerprint !== expected)
      throw new MigrationConflict(
        "Review the preview for these exact records and settings before importing.",
      );
    if (item.phase === "commit") return importJson(item);
    if (item.status !== "ready")
      throw new MigrationConflict(
        "Wait for the full preview to finish before importing.",
      );
    const queueJobId = await deps.boss.send(
      jobs.migrationImport.name,
      { importId: item.id, phase: "commit", cursor: 0 },
      { db: transactionDb(tx) },
    );
    if (!queueJobId) throw new Error("Could not queue migration import");
    const [updated] = await tx
      .update(migrationImports)
      .set({
        phase: "commit",
        status: "queued",
        dismissedAt: null,
        approvedByUserId: scope.userId,
        queueJobId,
        result: emptySummary(item.fingerprint),
        error: null,
        updatedAt: new Date(),
      })
      .where(where)
      .returning();
    if (!updated) throw new Error("Migration import was not stored");
    return importJson(updated);
  });
}
export function retryImport(
  deps: { db: Database; boss: JobQueue },
  scope: MigrationScope & { id: string },
) {
  return deps.db.transaction(async (tx) => {
    const where = and(
      eq(migrationImports.id, scope.id),
      eq(migrationImports.workspaceId, scope.workspaceId),
    );
    const [item] = await tx
      .select()
      .from(migrationImports)
      .where(where)
      .for("update");
    if (!item)
      throw new MigrationNotFound("Import not found in this workspace.");
    if (item.status === "blocked")
      throw new MigrationConflict(
        "This import needs a correction. Upload a corrected export and prepare a new preview.",
      );
    if (item.status !== "failed") return importJson(item);
    const cursor =
      item.phase === "commit" ? item.committedRecords : item.processedRecords;
    const queueJobId = await deps.boss.send(
      jobs.migrationImport.name,
      { importId: item.id, phase: item.phase, cursor },
      { db: transactionDb(tx) },
    );
    if (!queueJobId) throw new Error("Could not queue migration retry");
    const [updated] = await tx
      .update(migrationImports)
      .set({
        status: "queued",
        dismissedAt: null,
        error: null,
        queueJobId,
        approvedByUserId:
          item.phase === "commit" ? scope.userId : item.approvedByUserId,
        updatedAt: new Date(),
      })
      .where(where)
      .returning();
    if (!updated) throw new Error("Migration retry was not stored");
    return importJson(updated);
  });
}
