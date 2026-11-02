import type { Database, QueueJob } from "@dop/db";
import type { Logger } from "@dop/logger";
import { definitionOf } from "./definitions.ts";
import type { Schedule } from "./maintenance.ts";
import { completeJob, failJob, renewLease } from "./store.ts";

/** What a handler is given for one run of a job. */
export type RunningJob<T> = {
  id: string;
  name: string;
  data: T;
  /** Retries already made: 0 on the first try. */
  retryCount: number;
  retryLimit: number;
  /** When the job became due; the run started this long after. */
  dueAt: Date;
  /** Aborted when the run loses its lease or overruns: stop and throw. */
  signal: AbortSignal;
};

export type WorkOptions = {
  /** Runs of this job type at once in this process. */
  localConcurrency?: number;
  pollingIntervalSeconds?: number;
};

export type Handler = (batch: RunningJob<unknown>[]) => Promise<void>;

/**
 * Where job types are registered: the Node runner, which polls, and the
 * Cloudflare dispatcher, which runs when woken. Apps register against this,
 * so the same jobs run on either.
 */
export type JobRegistry = {
  /** Handles one job type. */
  work(name: string, options: WorkOptions, handler: Handler): void;
  /** Runs a job type on a cron schedule (UTC), once a minute at most. */
  schedule(entry: Schedule): void;
};

/**
 * Runs one claimed job: renews its lease while it works (for job types
 * with a heartbeat), aborts it if it overruns or loses the lease, then
 * records how it went. A handler that throws counts as a failed try.
 * Returns the seconds until its retry, or null when none is due.
 */
export async function runOne(
  deps: { db: Database; logger: Logger },
  job: QueueJob,
  handler: Handler,
): Promise<number | null> {
  const { settings } = definitionOf(job.name);
  const controller = new AbortController();
  const overrun = setTimeout(
    () => controller.abort(),
    settings.expireSeconds * 1000,
  );
  const heartbeat = settings.heartbeatSeconds
    ? setInterval(() => {
        void renewLease(deps.db, job).then(
          (ours) => ours || controller.abort(),
          () => controller.abort(),
        );
      }, settings.heartbeatSeconds * 1000)
    : undefined;
  try {
    await handler([
      {
        id: job.id,
        name: job.name,
        data: job.data,
        retryCount: job.retryCount,
        retryLimit: job.retryLimit,
        dueAt: job.startAfter,
        signal: controller.signal,
      },
    ]);
    // A stopped run may have returned early without finishing its work:
    // retry it like a failure rather than take it as done.
    if (controller.signal.aborted)
      throw new Error("The run was stopped: it overran or lost its lease.");
    await completeJob(deps.db, job);
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.logger.error(
      { err: error, jobId: job.id, job: job.name, attempt: job.retryCount + 1 },
      "job failed",
    );
    return await failJob(deps.db, job, message);
  } finally {
    clearTimeout(overrun);
    if (heartbeat) clearInterval(heartbeat);
  }
}
