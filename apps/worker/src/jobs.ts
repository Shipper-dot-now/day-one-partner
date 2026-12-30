import {
  type Database,
  pruneRateLimits,
  pruneSiteSignInCodes,
  trackingPaused,
} from "@dop/db";
import type { EmailTransport } from "@dop/email";
import type { Logger } from "@dop/logger";
import type { ManagedPayouts } from "@dop/providers";
import { announcementStep, type JobRegistry, jobs, schedule } from "@dop/queue";
import { registerSignupMatch } from "./attribution/late-signup.ts";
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
import { runPayoutSchedules } from "./payout-sending/schedule.ts";
import { handBackBatch, sendPayoutBatch } from "./payout-sending/send.ts";
import { canSend } from "./payout-sending/sender.ts";
import { syncSentPayouts } from "./payout-sending/sync.ts";
import { createProviderPayments } from "./provider-events/payment-history.ts";
import {
  type ProviderSyncDeps,
  providerConnectionsToSync,
  syncProviderConnection,
} from "./provider-sync/sync.ts";
import {
  connectionsToReconcile,
  type ReconcileDeps,
  reconcileConnection,
} from "./reconcile/reconcile.ts";
import type { IsPaused } from "./stripe-events/hold.ts";
import { createPaddleEmail } from "./stripe-events/paddle-email.ts";
import { processStripeEvent } from "./stripe-events/process.ts";
import { pruneProviderEvents } from "./stripe-events/prune.ts";
import { requeueStuckEvents } from "./stripe-events/stuck.ts";
import { QUIET_POLL_MS } from "./stripe-sync/poll.ts";
import {
  dueKeyConnections,
  earliestKeySync,
  type SyncDeps,
  syncKeyConnection,
} from "./stripe-sync/sync-events.ts";
import type { WebhookDeps } from "./webhooks/deliver.ts";
import { registerWebhookJobs } from "./webhooks/jobs.ts";

export type JobDeps = SyncDeps &
  ProviderSyncDeps &
  ReconcileDeps &
  NotificationDeps &
  BillingDeps &
  WebhookDeps & {
    db: Database;
    logger: Logger;
    emailTransport: EmailTransport;
    hashIp: (ip: string) => string;
    /** Whether payouts may be sent through PayPal (see @dop/payouts). */
    automaticPayouts: boolean;
    /** Managed payouts, where the build and install offer them. */
    managedPayouts: ManagedPayouts | null;
    /**
     * Told when no restricted-key connection needs fetching before a time,
     * so a host that pays to wake the database each minute can skip the
     * checks until then (see cloudflare.ts). A connection made meanwhile
     * is fetched at once by its own job, which tells the host again.
     */
    keySyncRest?: (until: Date) => Promise<void>;
  };

/**
 * How often the check for due restricted-key connections runs. Each
 * connection has its own pace (stripe-sync/poll.ts), and a host that can
 * remember when the next is due skips the checks in between.
 */
export const KEY_SYNC_CRON = "* * * * *";
/** When the daily check against Stripe runs (UTC). */
export const RECONCILE_CRON = "15 3 * * *";
/** How often promoters hear about new commissions. */
export const COMMISSION_EMAILS_CRON = "*/15 * * * *";
/** When companies are reminded about waiting payouts (UTC). */
export const PAYOUT_REMINDERS_CRON = "0 9 * * *";
/** How often payouts sent through PayPal are checked. */
export const PAYOUT_SYNC_CRON = "*/15 * * * *";
/** Hourly: automatic payouts due today. */
export const PAYOUT_SCHEDULE_CRON = "5 * * * *";
/** Hourly, at a quiet minute: Paddle and Polar catch-up. */
export const PROVIDER_SYNC_CRON = "20 * * * *";
/** When events that ran out of retries get another day of tries (UTC). */
export const STUCK_EVENTS_CRON = "45 2 * * *";
/** Hourly, at a quiet minute: ended rate-limit windows. */
export const PRUNE_RATE_LIMITS_CRON = "50 * * * *";

/** Daily, at a quiet minute: old processed provider events. */
export const PRUNE_PROVIDER_EVENTS_CRON = "40 4 * * *";

/** Whether a workspace's tracking is paused for not paying (see hold.ts). */
const pausedFor =
  (deps: JobDeps): IsPaused =>
  (workspaceId, at) =>
    trackingPaused(deps.db, {
      workspaceId,
      livemode: deps.livemode,
      now: at,
      defaults: deps.billing,
    });

/** What processing a Stripe event needs; a paused workspace's are held. */
const eventDeps = (deps: JobDeps) => ({
  db: deps.db,
  logger: deps.logger,
  hashIp: deps.hashIp,
  stripeFor: deps.stripeFor,
  paddleEmail: createPaddleEmail({
    db: deps.db,
    cipher: deps.cipher,
    clients: deps.providerClients,
  }),
  providerPayments: createProviderPayments({
    db: deps.db,
    cipher: deps.cipher,
    clients: deps.providerClients,
  }),
  boss: deps.boss,
  paused: pausedFor(deps),
});

/** Subscribes this process to every queue it handles and starts schedules. */
export function registerJobs(runner: JobRegistry, deps: JobDeps): void {
  registerEmailJob(runner, deps);
  registerSignupMatch(runner, eventDeps(deps));
  registerMigrationJobs(runner, deps);
  registerConnectorJobs(runner, deps);
  registerCustomerActivationJobs(runner, deps);
  runner.work(jobs.stripeEvent.name, { localConcurrency: 5 }, async (batch) => {
    for (const job of batch) {
      const { eventId } = jobs.stripeEvent.payload.parse(job.data);
      const outcome = await processStripeEvent(eventDeps(deps), eventId);
      deps.logger.info(
        { eventId, outcome, attempt: job.retryCount + 1 },
        "stripe event job",
      );
    }
  });

  runner.work(jobs.stripeKeySyncDue.name, {}, async () => {
    const now = new Date();
    const { due, nextAt } = await dueKeyConnections(deps.db, now);
    // Nothing due: rest until the next one, or a while when there is none.
    if (!due.length) {
      await deps.keySyncRest?.(
        nextAt ?? new Date(now.getTime() + QUIET_POLL_MS),
      );
    }
    for (const connectionId of due) {
      // The queue keeps one job per connection, so a slow fetch isn't doubled.
      await deps.boss.send(
        jobs.stripeKeySync.name,
        { connectionId },
        { singletonKey: connectionId },
      );
    }
  });

  runner.work(
    jobs.stripeKeySync.name,
    { localConcurrency: 5 },
    async (batch) => {
      for (const job of batch) {
        const { connectionId } = jobs.stripeKeySync.payload.parse(job.data);
        const outcome = await syncKeyConnection(deps, connectionId);
        deps.logger.debug({ connectionId, outcome }, "stripe key sync");
      }
      // Each fetch moves its connection's next time; the host hears the
      // earliest, which also undoes a rest made before a new connection.
      const next = await earliestKeySync(deps.db);
      await deps.keySyncRest?.(next ?? new Date(Date.now() + QUIET_POLL_MS));
    },
  );

  runner.work(jobs.reconcileDue.name, {}, async () => {
    for (const connectionId of await connectionsToReconcile(deps.db)) {
      await deps.boss.send(
        jobs.reconcile.name,
        { connectionId },
        { singletonKey: connectionId },
      );
    }
  });

  runner.work(jobs.reconcile.name, {}, async (batch) => {
    for (const job of batch) {
      const { connectionId } = jobs.reconcile.payload.parse(job.data);
      const run = await reconcileConnection(
        { ...deps, paused: pausedFor(deps) },
        connectionId,
      );
      deps.logger.info(
        { connectionId, status: run?.status, fixed: run?.fixed },
        "reconciliation",
      );
    }
  });

  registerProviderSyncJobs(runner, deps);
  registerPayoutSendingJobs(runner, deps);

  runner.work(jobs.stuckEvents.name, {}, async () => {
    const outcome = await requeueStuckEvents(deps, new Date());
    deps.logger.info(outcome, "stuck events");
  });

  registerNotificationJobs(runner, deps);
  registerWebhookJobs(runner, deps);
  registerBillingJobs(runner, {
    ...deps,
    paused: pausedFor(deps),
    processEvent: (eventId) => processStripeEvent(eventDeps(deps), eventId),
  });
  runner.schedule(schedule(jobs.stripeKeySyncDue.name, KEY_SYNC_CRON));
  runner.schedule(schedule(jobs.reconcileDue.name, RECONCILE_CRON));
  runner.schedule(schedule(jobs.stuckEvents.name, STUCK_EVENTS_CRON));
  runner.work(jobs.pruneRateLimits.name, {}, async () => {
    deps.logger.info(
      {
        deleted: await pruneRateLimits(deps.db),
        // Sign-in codes for companies' own domains, once expired.
        siteCodes: await pruneSiteSignInCodes(deps.db, new Date()),
      },
      "rate limits pruned",
    );
  });
  runner.schedule(schedule(jobs.pruneRateLimits.name, PRUNE_RATE_LIMITS_CRON));
  runner.work(jobs.pruneProviderEvents.name, {}, async ([job]) => {
    deps.logger.info(
      await pruneProviderEvents(deps.db, new Date(), job?.signal),
      "provider events pruned",
    );
  });
  runner.schedule(
    schedule(jobs.pruneProviderEvents.name, PRUNE_PROVIDER_EVENTS_CRON),
  );
}

function registerProviderSyncJobs(runner: JobRegistry, deps: JobDeps) {
  runner.work(jobs.providerSyncDue.name, {}, async () => {
    for (const connectionId of await providerConnectionsToSync(deps.db)) {
      // One waiting or running catch-up per connection.
      await deps.boss.send(
        jobs.providerSync.name,
        { connectionId },
        { singletonKey: connectionId },
      );
    }
  });
  runner.work(jobs.providerSync.name, {}, async (batch) => {
    for (const job of batch) {
      const { connectionId } = jobs.providerSync.payload.parse(job.data);
      const result = await syncProviderConnection(deps, connectionId);
      deps.logger.info({ connectionId, result }, "provider sync");
    }
  });
  runner.schedule(schedule(jobs.providerSyncDue.name, PROVIDER_SYNC_CRON));
}

function registerPayoutSendingJobs(runner: JobRegistry, deps: JobDeps) {
  runner.work(jobs.payoutSend.name, {}, async (batch) => {
    for (const job of batch) {
      const input = jobs.payoutSend.payload.parse(job.data);
      const outcome = canSend(deps, input.provider)
        ? await sendPayoutBatch(deps, input)
        : await handBackBatch(deps, input);
      deps.logger.info({ ...input, outcome }, "payout send");
    }
  });
  runner.work(jobs.payoutSync.name, {}, async () => {
    deps.logger.info(await syncSentPayouts(deps), "payout status check");
  });
  runner.work(jobs.payoutScheduleDue.name, {}, async () => {
    if (!deps.automaticPayouts && !deps.managedPayouts) return;
    deps.logger.info(await runPayoutSchedules(deps), "payout schedules");
  });
  runner.schedule(schedule(jobs.payoutSync.name, PAYOUT_SYNC_CRON));
  runner.schedule(schedule(jobs.payoutScheduleDue.name, PAYOUT_SCHEDULE_CRON));
}

function registerNotificationJobs(runner: JobRegistry, deps: JobDeps) {
  runner.work(jobs.commissionEmails.name, {}, async () => {
    const sent = await sendCommissionEmails(deps, new Date());
    deps.logger.info(sent, "commission emails");
  });
  runner.work(jobs.payoutReminders.name, {}, async () => {
    const sent = await sendPayoutReminders(deps, new Date());
    deps.logger.info(sent, "payout reminders");
  });
  // An announcement, a page of emails at a time (@dop/queue announcements).
  runner.work(jobs.announcementSend.name, {}, async (batch) => {
    for (const job of batch)
      await announcementStep(
        deps,
        jobs.announcementSend.payload.parse(job.data),
      );
  });
  runner.schedule(schedule(jobs.commissionEmails.name, COMMISSION_EMAILS_CRON));
  runner.schedule(schedule(jobs.payoutReminders.name, PAYOUT_REMINDERS_CRON));
}
