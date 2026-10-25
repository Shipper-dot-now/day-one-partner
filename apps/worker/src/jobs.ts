import type { Database } from "@dop/db";
import type { EmailTransport } from "@dop/email";
import type { Logger } from "@dop/logger";
import { jobs, type PgBoss } from "@dop/queue";
import { registerBillingJobs } from "./billing/jobs.ts";
import type { BillingDeps } from "./billing/usage.ts";
import { registerEmailJob } from "./email.ts";
import { registerConnectorJobs } from "./migrations/connector-jobs.ts";
import { registerCustomerActivationJobs } from "./migrations/customer-activation.ts";
import { registerMigrationJobs } from "./migrations/jobs.ts";
import {
  type NotificationDeps,
  sendCommissionEmails,
} from "./notifications/commission-emails.ts";
import { sendPayoutReminders } from "./notifications/payout-reminders.ts";
import {
  connectionsToReconcile,
  type ReconcileDeps,
  reconcileConnection,
} from "./reconcile/reconcile.ts";
import { processStripeEvent } from "./stripe-events/process.ts";
import { requeueStuckEvents } from "./stripe-events/stuck.ts";
import {
  dueKeyConnections,
  type SyncDeps,
  syncKeyConnection,
} from "./stripe-sync/sync-events.ts";

export type JobDeps = SyncDeps &
  ReconcileDeps &
  NotificationDeps &
  BillingDeps & {
    db: Database;
    logger: Logger;
    emailTransport: EmailTransport;
    hashIp: (ip: string) => string;
  };

/** How often restricted-key connections are checked for new events. */
export const KEY_SYNC_CRON = "* * * * *";
/** When the daily check against Stripe runs (UTC). */
export const RECONCILE_CRON = "15 3 * * *";
/** How often promoters hear about new commissions. */
export const COMMISSION_EMAILS_CRON = "*/15 * * * *";
/** When companies are reminded about waiting payouts (UTC). */
export const PAYOUT_REMINDERS_CRON = "0 9 * * *";
/** When events that ran out of retries get another day of tries (UTC). */
export const STUCK_EVENTS_CRON = "45 2 * * *";

/** Subscribes this process to every queue it handles and starts schedules. */
export async function registerJobs(boss: PgBoss, deps: JobDeps): Promise<void> {
  await registerEmailJob(boss, deps);
  await registerMigrationJobs(boss, deps);
  await registerConnectorJobs(boss, deps);
  await registerCustomerActivationJobs(boss, deps);
  await boss.work(
    jobs.stripeEvent.name,
    { localConcurrency: 5 },
    async (batch) => {
      for (const job of batch) {
        const { eventId } = jobs.stripeEvent.payload.parse(job.data);
        const outcome = await processStripeEvent(
          {
            db: deps.db,
            logger: deps.logger,
            hashIp: deps.hashIp,
            stripeFor: deps.stripeFor,
            boss,
          },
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

  await boss.work(jobs.reconcileDue.name, async () => {
    for (const connectionId of await connectionsToReconcile(deps.db)) {
      await boss.send(
        jobs.reconcile.name,
        { connectionId },
        { singletonKey: connectionId },
      );
    }
  });

  await boss.work(jobs.reconcile.name, async (batch) => {
    for (const job of batch) {
      const { connectionId } = jobs.reconcile.payload.parse(job.data);
      const run = await reconcileConnection(deps, connectionId);
      deps.logger.info(
        { connectionId, status: run?.status, fixed: run?.fixed },
        "reconciliation",
      );
    }
  });

  await boss.work(jobs.stuckEvents.name, async () => {
    const outcome = await requeueStuckEvents({ ...deps, boss }, new Date());
    deps.logger.info(outcome, "stuck events");
  });

  await registerNotificationJobs(boss, deps);
  await registerBillingJobs(boss, deps);
  await boss.schedule(jobs.stripeKeySyncDue.name, KEY_SYNC_CRON);
  await boss.schedule(jobs.reconcileDue.name, RECONCILE_CRON);
  await boss.schedule(jobs.stuckEvents.name, STUCK_EVENTS_CRON);
}

async function registerNotificationJobs(boss: PgBoss, deps: JobDeps) {
  await boss.work(jobs.commissionEmails.name, async () => {
    const sent = await sendCommissionEmails(deps, new Date());
    deps.logger.info(sent, "commission emails");
  });
  await boss.work(jobs.payoutReminders.name, async () => {
    const sent = await sendPayoutReminders(deps, new Date());
    deps.logger.info(sent, "payout reminders");
  });
  await boss.schedule(jobs.commissionEmails.name, COMMISSION_EMAILS_CRON);
  await boss.schedule(jobs.payoutReminders.name, PAYOUT_REMINDERS_CRON);
}
