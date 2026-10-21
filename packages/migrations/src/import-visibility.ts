import { type Database, migrationImports } from "@dop/db";
import { and, eq } from "drizzle-orm";
import { importJson } from "./import-store.ts";
import { MigrationConflict } from "./records.ts";
import { MigrationNotFound } from "./upload-store.ts";

export function setImportVisibility(
  db: Database,
  scope: { workspaceId: string; id: string },
  dismissed: boolean,
) {
  return db.transaction(async (tx) => {
    const where = and(
      eq(migrationImports.workspaceId, scope.workspaceId),
      eq(migrationImports.id, scope.id),
    );
    const [item] = await tx
      .select()
      .from(migrationImports)
      .where(where)
      .for("update");
    if (!item)
      throw new MigrationNotFound("Import not found in this workspace.");
    if (!["failed", "blocked", "completed"].includes(item.status))
      throw new MigrationConflict(
        "Only failed or completed imports can be dismissed. Running imports stay visible.",
      );
    const [updated] = await tx
      .update(migrationImports)
      .set({ dismissedAt: dismissed ? (item.dismissedAt ?? new Date()) : null })
      .where(where)
      .returning();
    if (!updated) throw new Error("Import visibility was not stored");
    return importJson(updated);
  });
}
