import type { Database } from "@dop/db";
import type { EmailTransport } from "@dop/email";
import type { Logger } from "@dop/logger";
import { jobs, type PgBoss } from "@dop/queue";
import { registerEmailJob } from "./email.ts";
import { processStripeEvent } from "./stripe-events/process.ts";
import {
  dueKeyConnections,
  type SyncDeps,
  syncKeyConnection,
} from "./stripe-sync/sync-events.ts";

export type JobDeps = SyncDeps & {
  db: Database;
  logger: Logger;
  emailTransport: EmailTransport;
};

/** How often restricted-key connections are checked for new events. */
export const KEY_SYNC_CRON = "* * * * *";

/** Subscribes this process to every queue it handles and starts schedules. */
export async function registerJobs(boss: PgBoss, deps: JobDeps): Promise<void> {
  await registerEmailJob(boss, deps);
  await boss.work(
    jobs.stripeEvent.name,
    { localConcurrency: 5 },
    async (batch) => {
      for (const job of batch) {
        const { eventId } = jobs.stripeEvent.payload.parse(job.data);
        const outcome = await processStripeEvent(
          { db: deps.db, logger: deps.logger },
          eventId,
        );
        deps.logger.info(
          { eventId, outcome, attempt: job.retryCount + 1 },
          "stripe event job",
        );
      }
    },
  );

  await boss.work(jobs.stripeKeySyncDue.name, async () => {
    for (const connectionId of await dueKeyConnections(deps.db)) {
      // The queue keeps one job per connection, so a slow fetch isn't doubled.
      await boss.send(
        jobs.stripeKeySync.name,
        { connectionId },
        { singletonKey: connectionId },
      );
    }
  });

  await boss.work(
    jobs.stripeKeySync.name,
    { localConcurrency: 5 },
    async (batch) => {
      for (const job of batch) {
        const { connectionId } = jobs.stripeKeySync.payload.parse(job.data);
        const outcome = await syncKeyConnection(deps, connectionId);
        deps.logger.debug({ connectionId, outcome }, "stripe key sync");
      }
    },
  );

  await boss.schedule(jobs.stripeKeySyncDue.name, KEY_SYNC_CRON);
}
