import { type Database, migrationImports, migrationUploads } from "@dop/db";
import type { Logger } from "@dop/logger";
import {
  inspectUpload,
  MigrationApprovalRequired,
  MigrationConflict,
  processImport,
} from "@dop/migrations/background";
import {
  type JobQueue,
  type JobRegistry,
  jobs,
  type RunningJob,
} from "@dop/queue";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";

type Dependencies = { db: Database; boss: JobQueue; logger: Logger };
export function registerMigrationJobs(runner: JobRegistry, deps: Dependencies) {
  runner.work(
    jobs.migrationUpload.name,
    { localConcurrency: 2, pollingIntervalSeconds: 1 },
    async (batch) => {
      for (const job of batch)
        await uploadJob(deps, {
          ...job,
          data: jobs.migrationUpload.payload.parse(job.data),
        });
    },
  );
  runner.work(
    jobs.migrationImport.name,
    { localConcurrency: 2, pollingIntervalSeconds: 1 },
    async (batch) => {
      for (const job of batch)
        await importJob(deps, {
          ...job,
          data: jobs.migrationImport.payload.parse(job.data),
        });
    },
  );
}
async function uploadJob(
  deps: Dependencies,
  job: RunningJob<z.infer<typeof jobs.migrationUpload.payload>>,
) {
  const { uploadId } = job.data;
  try {
    await inspectUpload(deps.db, uploadId, {
      jobId: job.id,
      signal: job.signal,
    });
  } catch (error) {
    if (job.signal.aborted) throw new Error("Upload worker claim ended");
    const permanent = error instanceof MigrationConflict;
    const last = permanent || job.retryCount >= job.retryLimit;
    await deps.db
      .update(migrationUploads)
      .set({
        status: failureStatus(
          permanent && !(error instanceof MigrationApprovalRequired),
          last,
        ),
        error: permanent
          ? error.message
          : "File reading was interrupted. The worker will retry; you can resume if retries stop.",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(migrationUploads.id, uploadId),
          eq(migrationUploads.queueJobId, job.id),
        ),
      );
    deps.logger.warn(
      { uploadId, attempt: job.retryCount + 1, permanent },
      "migration upload worker attempt failed",
    );
    if (!permanent) throw new Error("Upload inspection failed");
  }
}
async function importJob(
  deps: Dependencies,
  job: RunningJob<z.infer<typeof jobs.migrationImport.payload>>,
) {
  const input = job.data;
  try {
    await processImport(deps, input, job.signal);
  } catch (error) {
    if (job.signal.aborted) throw new Error("Import worker claim ended");
    const permanent = error instanceof MigrationConflict;
    const last = permanent || job.retryCount >= job.retryLimit;
    await deps.db
      .update(migrationImports)
      .set({
        status: failureStatus(
          permanent && !(error instanceof MigrationApprovalRequired),
          last,
        ),
        error: permanent
          ? error.message
          : "A batch was interrupted. The worker will retry from its last saved position.",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(migrationImports.id, input.importId),
          eq(migrationImports.queueJobId, job.id),
          eq(migrationImports.phase, input.phase),
        ),
      );
    deps.logger.warn(
      {
        importId: input.importId,
        phase: input.phase,
        cursor: input.cursor,
        attempt: job.retryCount + 1,
        permanent,
      },
      "migration worker attempt failed",
    );
    if (!permanent) throw new Error("Migration batch failed");
  }
}

function failureStatus(permanent: boolean, last: boolean) {
  if (permanent) return "blocked";
  return last ? "failed" : "retrying";
}
