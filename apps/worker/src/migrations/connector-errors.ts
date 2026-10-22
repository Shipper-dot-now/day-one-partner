import { type Database, migrationConnectors } from "@dop/db";
import type { Logger } from "@dop/logger";
import { MigrationConflict } from "@dop/migrations/background";
import { SourceUnavailable } from "@dop/migrations/connectors";
import { jobs, type PgBoss, transactionDb } from "@dop/queue";
import { and, eq, inArray } from "drizzle-orm";
import type { JobWithMetadata } from "pg-boss";
import { z } from "zod";
export async function connectorJobError(
  deps: { db: Database; boss: PgBoss; logger: Logger },
  job: JobWithMetadata<z.infer<typeof jobs.migrationConnector.payload>>,
  error: unknown,
) {
  if (job.signal.aborted)
    throw new Error("Source migration worker claim ended");
  const input = job.data;
  const permanent =
    error instanceof MigrationConflict || error instanceof z.ZodError;
  if (error instanceof SourceUnavailable && input.sourceRetries < 12)
    return deferConnector(deps, input, error);
  if (
    permanent ||
    error instanceof SourceUnavailable ||
    job.retryCount >= job.retryLimit
  )
    await deps.db
      .update(migrationConnectors)
      .set({
        status: "failed",
        error:
          error instanceof MigrationConflict
            ? error.message
            : "The source response could not be imported. Check API access and source data, then retry or upload exports.",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(migrationConnectors.id, input.connectorId),
          eq(migrationConnectors.step, input.step),
          inArray(migrationConnectors.status, ["discovering", "switching"]),
        ),
      );
  deps.logger.warn(
    { connectorId: input.connectorId, step: input.step, permanent },
    "source migration attempt failed",
  );
  if (!permanent && !(error instanceof SourceUnavailable))
    throw new Error("Source migration step failed");
}
async function deferConnector(
  deps: { db: Database; boss: PgBoss },
  input: z.infer<typeof jobs.migrationConnector.payload>,
  error: SourceUnavailable,
) {
  await deps.db.transaction(async (tx) => {
    const [item] = await tx
      .select()
      .from(migrationConnectors)
      .where(
        and(
          eq(migrationConnectors.id, input.connectorId),
          eq(migrationConnectors.step, input.step),
          inArray(migrationConnectors.status, ["discovering", "switching"]),
        ),
      )
      .for("update");
    if (!item) return;
    const queueJobId = await deps.boss.send(
      jobs.migrationConnector.name,
      { ...input, sourceRetries: input.sourceRetries + 1 },
      { db: transactionDb(tx), startAfter: error.retryAfter },
    );
    if (!queueJobId) throw new Error("Could not defer migration request");
    await tx
      .update(migrationConnectors)
      .set({ queueJobId, error: error.message, updatedAt: new Date() })
      .where(
        and(
          eq(migrationConnectors.id, input.connectorId),
          eq(migrationConnectors.step, input.step),
          inArray(migrationConnectors.status, ["discovering", "switching"]),
        ),
      );
  });
}
