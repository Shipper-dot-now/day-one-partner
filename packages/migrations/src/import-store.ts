import {
  type Database,
  type Executor,
  type MigrationImport,
  migrationImports,
  programs,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { z } from "zod";
import { type ImportCreate, ImportStatus } from "./background-contracts.ts";
import { emptySummary } from "./progress.ts";
import { fingerprint, MigrationConflict } from "./records.ts";
import {
  findUpload,
  MigrationNotFound,
  type MigrationScope,
} from "./upload-store.ts";

export async function findImport(
  db: Executor,
  scope: { workspaceId: string; id: string },
) {
  const [item] = await db
    .select()
    .from(migrationImports)
    .where(
      and(
        eq(migrationImports.workspaceId, scope.workspaceId),
        eq(migrationImports.id, scope.id),
      ),
    );
  if (!item) throw new MigrationNotFound("Import not found in this workspace.");
  return item;
}
export function importJson(item: MigrationImport) {
  return ImportStatus.parse({
    ...item,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
    dismissedAt: item.dismissedAt?.toISOString() ?? null,
  });
}
export async function createImport(
  deps: { db: Database; boss: JobQueue },
  scope: MigrationScope,
  input: z.infer<typeof ImportCreate>,
) {
  if (new Date(input.configuration.cutoverAt) > new Date())
    throw new MigrationConflict(
      "Cutover must be in the past. Choose when you stopped commission processing and payouts on the old platform.",
    );
  const [program] = await deps.db
    .select({ id: programs.id })
    .from(programs)
    .where(
      and(
        eq(programs.id, input.configuration.programId),
        eq(programs.workspaceId, scope.workspaceId),
      ),
    );
  if (!program)
    throw new MigrationConflict("Program not found in this workspace.");
  let totalRecords = 0;
  for (const kind of ["promoters", "customers", "balances"] as const) {
    const id = input.uploads[kind];
    if (!id) continue;
    const upload = await findUpload(deps.db, {
      workspaceId: scope.workspaceId,
      id,
    });
    if (
      upload.status !== "ready" ||
      upload.kind !== kind ||
      upload.source !== input.configuration.source
    )
      throw new MigrationConflict(
        "Every export must be ready and match its selected source and record type.",
      );
    totalRecords += upload.records;
  }
  if (!totalRecords)
    throw new MigrationConflict("Choose an export with records.");
  const hash = fingerprint({
    configuration: input.configuration,
    uploads: input.uploads,
  });
  return deps.db.transaction(async (tx) => {
    const [created] = await tx
      .insert(migrationImports)
      .values({
        id: input.id,
        workspaceId: scope.workspaceId,
        requestedByUserId: scope.userId,
        configuration: input.configuration,
        uploads: input.uploads,
        fingerprint: hash,
        totalRecords,
        summary: emptySummary(hash),
      })
      .onConflictDoNothing()
      .returning();
    const item =
      created ??
      (await findImport(tx, { workspaceId: scope.workspaceId, id: input.id }));
    if (item.fingerprint !== hash)
      throw new MigrationConflict(
        "This import ID already belongs to different records or settings.",
      );
    if (!created) return importJson(item);
    const queueJobId = await deps.boss.send(
      jobs.migrationImport.name,
      { importId: item.id, phase: "preview", cursor: 0 },
      { db: transactionDb(tx) },
    );
    if (!queueJobId) throw new Error("Could not queue migration preview");
    const [updated] = await tx
      .update(migrationImports)
      .set({ queueJobId })
      .where(
        and(
          eq(migrationImports.id, item.id),
          eq(migrationImports.workspaceId, scope.workspaceId),
        ),
      )
      .returning();
    if (!updated) throw new Error("Migration preview was not stored");
    return importJson(updated);
  });
}
export async function importStatus(
  deps: { db: Database; boss: JobQueue },
  scope: { workspaceId: string; id: string },
) {
  let item = await findImport(deps.db, scope);
  if (
    item.queueJobId &&
    ["queued", "validating", "importing", "retrying"].includes(item.status)
  ) {
    const job = await deps.boss.getJobById(
      jobs.migrationImport.name,
      item.queueJobId,
    );
    if (job && ["failed", "cancelled"].includes(job.state)) {
      await deps.db
        .update(migrationImports)
        .set({
          status: "failed",
          error:
            "Background processing stopped. Retry to continue from the last saved batch.",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(migrationImports.id, item.id),
            eq(migrationImports.workspaceId, scope.workspaceId),
            eq(migrationImports.queueJobId, item.queueJobId),
          ),
        );
      item = await findImport(deps.db, scope);
    }
  }
  return importJson(item);
}
export async function listImports(
  deps: { db: Database; boss: JobQueue },
  workspaceId: string,
  includeDismissed = false,
) {
  const items = await deps.db
    .select({ id: migrationImports.id })
    .from(migrationImports)
    .where(
      and(
        eq(migrationImports.workspaceId, workspaceId),
        includeDismissed ? undefined : isNull(migrationImports.dismissedAt),
      ),
    )
    .orderBy(desc(migrationImports.createdAt))
    .limit(20);
  const [dismissed] = await deps.db
    .select({ id: migrationImports.id })
    .from(migrationImports)
    .where(
      and(
        eq(migrationImports.workspaceId, workspaceId),
        isNotNull(migrationImports.dismissedAt),
      ),
    )
    .limit(1);
  return {
    hasDismissed: Boolean(dismissed),
    imports: await Promise.all(
      items.map((item) => importStatus(deps, { workspaceId, id: item.id })),
    ),
  };
}
