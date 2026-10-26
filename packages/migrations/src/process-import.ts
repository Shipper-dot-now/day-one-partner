import {
  type Database,
  type MigrationImport,
  type MigrationProgressSummary,
  migrationImports,
  migrationRuns,
  programs,
  type Transaction,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { MigrationConflict } from "./records.ts";
import { commitBatch } from "./worker-commit.ts";
import { previewBatch } from "./worker-preview.ts";

type BatchInput = z.infer<typeof jobs.migrationImport.payload>;
type Context = {
  tx: Transaction;
  boss: JobQueue;
  item: MigrationImport;
  input: BatchInput;
  signal: AbortSignal;
};
export function processImport(
  deps: { db: Database; boss: JobQueue },
  input: BatchInput,
  signal: AbortSignal,
) {
  return deps.db.transaction(async (tx) => {
    signal.throwIfAborted();
    const [item] = await tx
      .select()
      .from(migrationImports)
      .where(eq(migrationImports.id, input.importId))
      .for("update");
    if (
      !item ||
      item.phase !== input.phase ||
      ["ready", "completed", "failed", "blocked"].includes(item.status)
    )
      return;
    const cursor =
      input.phase === "preview" ? item.processedRecords : item.committedRecords;
    if (cursor !== input.cursor) return;
    const [program] = await tx
      .select({ id: programs.id })
      .from(programs)
      .where(
        and(
          eq(programs.id, item.configuration.programId),
          eq(programs.workspaceId, item.workspaceId),
        ),
      );
    if (!program)
      throw new MigrationConflict(
        "Destination program is no longer available in this workspace.",
      );
    const result =
      input.phase === "preview"
        ? await previewBatch(tx, item, signal)
        : await commitBatch(tx, item, signal);
    await persistBatch({ tx, boss: deps.boss, item, input, signal }, result);
  });
}
async function persistBatch(
  ctx: Context,
  result: { summary: MigrationProgressSummary; count: number },
) {
  const { tx, item, input } = ctx;
  const preview = input.phase === "preview";
  const next =
    (preview ? item.processedRecords : item.committedRecords) + result.count;
  const done = next === item.totalRecords;
  if (next > item.totalRecords)
    throw new MigrationConflict(
      "Prepared record counts changed. Prepare a new preview.",
    );
  let queueJobId = item.queueJobId;
  if (!done) {
    queueJobId = await ctx.boss.send(
      jobs.migrationImport.name,
      { ...input, cursor: next },
      { db: transactionDb(tx) },
    );
    if (!queueJobId)
      throw new Error("Could not queue the next migration batch");
  }
  const status = preview ? "validating" : "importing";
  const completed = preview ? "ready" : "completed";
  const progress = preview
    ? { processedRecords: next, summary: result.summary }
    : { committedRecords: next, result: result.summary };
  if (done && !preview)
    await tx
      .insert(migrationRuns)
      .values({
        workspaceId: item.workspaceId,
        requestedByUserId: item.approvedByUserId ?? item.requestedByUserId,
        fingerprint: item.fingerprint,
        source: item.configuration.source,
        sourceAccount: item.configuration.sourceAccount,
        programId: item.configuration.programId,
        summary: result.summary,
      })
      .onConflictDoNothing();
  ctx.signal.throwIfAborted();
  await tx
    .update(migrationImports)
    .set({
      ...progress,
      status: done ? completed : status,
      queueJobId,
      error: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(migrationImports.id, item.id),
        eq(migrationImports.workspaceId, item.workspaceId),
      ),
    );
}
