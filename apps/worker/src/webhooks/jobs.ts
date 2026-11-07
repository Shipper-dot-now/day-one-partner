import { webhookDeliveries } from "@dop/db";
import { type JobRegistry, jobs, schedule } from "@dop/queue";
import { and, lt, ne, sql } from "drizzle-orm";
import { deliverWebhook, type WebhookDeps } from "./deliver.ts";

/** Daily, at a quiet minute: finished deliveries older than a month. */
export const PRUNE_WEBHOOK_DELIVERIES_CRON = "20 4 * * *";

/** Sends webhook deliveries, and forgets old ones. */
export function registerWebhookJobs(runner: JobRegistry, deps: WebhookDeps) {
  runner.work(
    jobs.webhookDelivery.name,
    { localConcurrency: 10 },
    async (batch) => {
      for (const job of batch) {
        const { deliveryId } = jobs.webhookDelivery.payload.parse(job.data);
        const outcome = await deliverWebhook(deps, { ...job, deliveryId });
        deps.logger.info(
          { deliveryId, outcome, attempt: job.retryCount + 1 },
          "webhook delivery",
        );
      }
    },
  );
  runner.work(jobs.pruneWebhookDeliveries.name, {}, async () => {
    const deleted = await deps.db
      .delete(webhookDeliveries)
      .where(
        and(
          ne(webhookDeliveries.status, "pending"),
          lt(webhookDeliveries.createdAt, sql`now() - interval '30 days'`),
        ),
      )
      .returning({ id: webhookDeliveries.id });
    deps.logger.info({ deleted: deleted.length }, "webhook deliveries pruned");
  });
  runner.schedule(
    schedule(jobs.pruneWebhookDeliveries.name, PRUNE_WEBHOOK_DELIVERIES_CRON),
  );
}
