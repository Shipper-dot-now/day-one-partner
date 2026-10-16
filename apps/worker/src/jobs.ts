import type { Database } from "@dop/db";
import type { Logger } from "@dop/logger";
import { jobs, type PgBoss } from "@dop/queue";
import { processStripeEvent } from "./stripe-events/process.ts";

/** Subscribes this process to every queue it handles. */
export async function registerJobs(
  boss: PgBoss,
  deps: { db: Database; logger: Logger },
): Promise<void> {
  await boss.work(
    jobs.stripeEvent.name,
    { localConcurrency: 5 },
    async (batch) => {
      for (const job of batch) {
        const { eventId } = jobs.stripeEvent.payload.parse(job.data);
        const outcome = await processStripeEvent(deps, eventId);
        deps.logger.info(
          { eventId, outcome, attempt: job.retryCount + 1 },
          "stripe event job",
        );
      }
    },
  );
}
