import { emailSchema } from "@dop/email";
import { z } from "zod";

/** How a job type runs: its retries, duplicates and time limits. */
export type JobSettings = {
  /** standard: any number; exclusive: one waiting-or-running per key; stately: one waiting per key. */
  policy: "standard" | "exclusive" | "stately";
  /** Retries after the first try; 0 means one try only. */
  retryLimit: number;
  /** Seconds before a retry, doubled per attempt with `retryBackoff`. */
  retryDelay: number;
  retryBackoff: boolean;
  retryDelayMax?: number;
  /** How long one run may take in all. */
  expireSeconds: number;
  /**
   * Long runs renew their lease this often (seconds) instead of holding it
   * for the whole `expireSeconds`, so a crashed one is noticed quickly.
   */
  heartbeatSeconds?: number;
  /** How long a finished job is kept, for investigating. */
  deleteAfterSeconds: number;
};

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A job that runs once; a missed or failed run waits for the next. */
const once: JobSettings = {
  policy: "exclusive",
  retryLimit: 0,
  retryDelay: 0,
  retryBackoff: false,
  expireSeconds: 15 * MINUTE,
  deleteAfterSeconds: DAY,
};

/**
 * Provider events must not be dropped: back off up to ten minutes between
 * tries, for roughly a day, before the job fails for a human to inspect
 * (the daily stuck-events sweep then gives it another day).
 */
const providerEvent: JobSettings = {
  policy: "standard",
  retryLimit: 150,
  retryDelay: 1,
  retryBackoff: true,
  retryDelayMax: 10 * MINUTE,
  expireSeconds: 15 * MINUTE,
  deleteAfterSeconds: 7 * DAY,
};

const migration: JobSettings = {
  policy: "standard",
  retryLimit: 12,
  retryDelay: 5,
  retryBackoff: true,
  retryDelayMax: MINUTE,
  expireSeconds: 5 * MINUTE,
  heartbeatSeconds: 20,
  deleteAfterSeconds: 7 * DAY,
};

/**
 * A webhook delivery: eight tries over most of a day (10 minutes, doubling,
 * at most 8 hours apart). Each try waits 10 seconds for an answer.
 */
const webhookDelivery: JobSettings = {
  policy: "standard",
  retryLimit: 7,
  retryDelay: 10 * MINUTE,
  retryBackoff: true,
  retryDelayMax: 8 * HOUR,
  expireSeconds: MINUTE,
  deleteAfterSeconds: DAY,
};

const job = <T extends z.ZodType>(
  name: string,
  payload: T,
  settings: JobSettings,
) => ({ name, payload, settings });

/** Every background job type, with the payload it carries and how it runs. */
export const jobs = {
  migrationUpload: job("migration-upload", z.object({ uploadId: z.uuid() }), {
    ...migration,
    expireSeconds: DAY,
  }),
  migrationConnector: job(
    "migration-connector",
    z.object({
      connectorId: z.uuid(),
      step: z.number().int().nonnegative(),
      sourceRetries: z.number().int().nonnegative().default(0),
    }),
    migration,
  ),
  /**
   * Emails an import's affiliates their new dashboard link, a page at a
   * time: each page queues its emails and the next page together.
   */
  migrationTellAffiliates: job(
    "migration-tell-affiliates",
    z.object({
      connectorId: z.uuid(),
      /** The last person emailed (a user id); null for the first page. */
      after: z.string().nullable(),
    }),
    migration,
  ),
  migrationCustomerActivation: job(
    "migration-customer-activation",
    z.object({
      customerId: z.uuid(),
      step: z.number().int().nonnegative(),
    }),
    migration,
  ),
  migrationImport: job(
    "migration-import",
    z.object({
      importId: z.uuid(),
      phase: z.enum(["preview", "commit"]),
      cursor: z.number().int().nonnegative(),
    }),
    migration,
  ),
  email: job("email", emailSchema, {
    policy: "standard",
    retryLimit: 12,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 5 * MINUTE,
    expireSeconds: MINUTE,
    deleteAfterSeconds: HOUR,
  }),
  /** Act on one stored provider event (see the provider_events table). */
  stripeEvent: job(
    "stripe-event",
    z.object({ eventId: z.uuid() }),
    providerEvent,
  ),
  signupMatch: job(
    "signup-match",
    z.object({
      signupId: z.uuid(),
      livemode: z.boolean(),
      after: z.uuid().optional(),
    }),
    providerEvent,
  ),
  /** Daily: requeue provider events that ran out of retries. */
  stuckEvents: job("stuck-events", z.object({}), once),
  /**
   * Every minute: queue a fetch for each restricted-key connection. Keyed
   * per connection, so fetches never overlap; finished ones are kept an
   * hour, as there are many.
   */
  stripeKeySyncDue: job("stripe-key-sync-due", z.object({}), {
    ...once,
    deleteAfterSeconds: HOUR,
  }),
  /** Fetch one restricted-key connection's new events from Stripe. */
  stripeKeySync: job("stripe-key-sync", z.object({ connectionId: z.uuid() }), {
    ...once,
    deleteAfterSeconds: HOUR,
  }),
  /** Daily: queue a check against Stripe for every connection. */
  reconcileDue: job("reconcile-due", z.object({}), once),
  /** Compare one connection's records with Stripe and fill any gaps. */
  reconcile: job("reconcile", z.object({ connectionId: z.uuid() }), {
    ...once,
    // A big account's check takes a while.
    expireSeconds: HOUR,
  }),
  /** Hourly: queue a catch-up for each Paddle and Polar connection. */
  providerSyncDue: job("provider-sync-due", z.object({}), once),
  /**
   * Store whatever one Paddle or Polar connection's webhook missed: their
   * payments, refunds and (for Polar, which sends no events for them)
   * disputes since the last catch-up.
   */
  providerSync: job("provider-sync", z.object({ connectionId: z.uuid() }), {
    ...once,
    expireSeconds: 30 * MINUTE,
  }),
  /**
   * Send one batch's payouts through the company's connected PayPal (or,
   * later, other) account. Safe to retry: the provider does each batch
   * once. Keyed by batch and provider (payoutSendKey): one waits, and runs
   * for a batch never overlap.
   */
  payoutSend: job(
    "payout-send",
    z.object({
      batchId: z.uuid(),
      provider: z.enum(["paypal", "wise", "managed"]),
    }),
    {
      policy: "stately",
      retryLimit: 30,
      retryDelay: 30,
      retryBackoff: true,
      retryDelayMax: 30 * MINUTE,
      expireSeconds: 15 * MINUTE,
      deleteAfterSeconds: 7 * DAY,
    },
  ),
  /** Every 15 minutes: read what happened to payouts sent through a provider. */
  payoutSync: job("payout-sync", z.object({}), once),
  /** Hourly: run the workspaces' automatic payouts due today. */
  payoutScheduleDue: job("payout-schedule-due", z.object({}), once),
  /** Every 15 minutes: tell promoters about commissions they just earned. */
  commissionEmails: job("commission-emails", z.object({}), once),
  /** Daily: remind companies that promoters are waiting to be paid. */
  payoutReminders: job("payout-reminders", z.object({}), once),
  /** Hourly: delete rate-limit windows that have ended. */
  pruneRateLimits: job("prune-rate-limits", z.object({}), once),
  /** Act on one event from our own Stripe account (workspace billing). */
  billingEvent: job(
    "billing-event",
    z.object({ eventId: z.uuid() }),
    providerEvent,
  ),
  /** Daily: measure every workspace's all-revenue usage (a safety net). */
  billingUsage: job("billing-usage", z.object({}), once),
  /** Re-measure one workspace's usage after something changed it. */
  usageRecount: job(
    "usage-recount",
    z.object({ workspaceId: z.string().min(1) }),
    {
      // One waiting recount per workspace: changes in a burst share it.
      policy: "stately",
      retryLimit: 3,
      retryDelay: MINUTE,
      retryBackoff: false,
      expireSeconds: 15 * MINUTE,
      deleteAfterSeconds: HOUR,
    },
  ),
  /** Daily: add last month's usage fees to workspaces' invoices. */
  billingCharges: job("billing-charges", z.object({}), once),
  /** Hourly: move subscribers to the price of their next renewal's terms. */
  billingPrices: job("billing-prices", z.object({}), once),
  /** Hourly: email owners as a payment problem nears locking and pausing. */
  billingNotices: job("billing-notices", z.object({}), once),
  /**
   * Credit the held sales of a workspace that just paid, queued with the
   * payment; daily for every workspace, as a safety net.
   */
  billingResume: job(
    "billing-resume",
    z.object({ workspaceId: z.string().min(1).optional() }),
    {
      // One waiting resume per workspace: a burst of payments shares it.
      policy: "stately",
      retryLimit: 3,
      retryDelay: MINUTE,
      retryBackoff: false,
      expireSeconds: 15 * MINUTE,
      deleteAfterSeconds: HOUR,
    },
  ),
  /** Charge a workspace's unpaid fees to the card its owner just saved. */
  billingCard: job(
    "billing-card",
    z.object({ workspaceId: z.string().min(1) }),
    {
      // One waiting retry per workspace: a burst of card changes shares it.
      policy: "stately",
      retryLimit: 3,
      retryDelay: MINUTE,
      retryBackoff: false,
      expireSeconds: 15 * MINUTE,
      deleteAfterSeconds: HOUR,
    },
  ),
  /**
   * Emails a company's announcement to its affiliates, a page at a time:
   * each page queues its emails and the next page together.
   */
  announcementSend: job(
    "announcement-send",
    z.object({ announcementId: z.uuid(), after: z.string().nullable() }),
    migration,
  ),
  /** Send one event to one webhook endpoint (see webhook_deliveries). */
  webhookDelivery: job(
    "webhook-delivery",
    z.object({ deliveryId: z.uuid() }),
    webhookDelivery,
  ),
  /** Daily: forget finished webhook deliveries after a month. */
  pruneWebhookDeliveries: job("prune-webhook-deliveries", z.object({}), once),
  /** Daily: forget old processed provider events (see docs/jobs.md). */
  pruneProviderEvents: job("prune-provider-events", z.object({}), once),
} as const;

export type JobName = (typeof jobs)[keyof typeof jobs]["name"];
export type JobDefinition = (typeof jobs)[keyof typeof jobs];

const byName = new Map<string, JobDefinition>(
  Object.values(jobs).map((definition) => [definition.name, definition]),
);

/** The definition of a job type, by its name; throws for an unknown one. */
export function definitionOf(name: string): JobDefinition {
  const definition = byName.get(name);
  if (!definition) throw new Error(`Unknown job type ${name}`);
  return definition;
}
