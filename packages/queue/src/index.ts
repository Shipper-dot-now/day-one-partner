import type { Database, Executor } from "@dop/db";
import type { Email } from "@dop/email";
import { jobs } from "./definitions.ts";
import {
  findJob,
  insertJob,
  type JobState,
  listJobs,
  type QueuedJob,
  retryFailed,
  type SendOptions,
} from "./store.ts";

export {
  sendWakeups,
  type WakeMessage,
  type WakeQueue,
} from "./cloudflare.ts";
export { definitionOf, type JobName, jobs } from "./definitions.ts";
export { createJobDispatcher, type JobDispatcher } from "./dispatcher.ts";
export {
  dueSchedules,
  fireSchedules,
  maintainQueue,
  type Schedule,
  schedule,
} from "./maintenance.ts";
export type {
  Handler,
  JobRegistry,
  RunningJob,
  WorkOptions,
} from "./run-one.ts";
export { createJobRunner, type JobRunner } from "./runner.ts";
export {
  type JobState,
  type QueuedJob,
  type SendOptions,
  transactionDb,
} from "./store.ts";
export { createWakeups } from "./wakeups.ts";
export {
  emitAffiliateEvent,
  emitCommissionEvent,
  emitPayoutEvent,
} from "./webhook-emitters.ts";
export {
  affiliateWebhookData,
  commissionWebhookData,
  payoutWebhookData,
} from "./webhook-objects.ts";
export {
  emitWebhookEvent,
  type WebhookEvent,
  type WebhookPayload,
  type WebhookQueue,
} from "./webhooks.ts";

/**
 * Background jobs, kept in Postgres next to the data they're about (see
 * the queue_jobs table). The API and the worker both send; only the worker
 * runs them (createJobRunner).
 */
export type JobQueue = {
  /**
   * Queues a job; pass `db` (a transaction) to commit it with the data it
   * refers to. Returns the job's id, or null when its policy refused it
   * as a duplicate.
   */
  send(
    name: string,
    data: unknown,
    options?: SendOptions,
  ): Promise<string | null>;
  getJobById(name: string, id: string): Promise<JobState | null>;
  /** Jobs of one type (or the one with `id`), for operators and tests. */
  findJobs<T = unknown>(
    name: string,
    filter?: { id?: string },
  ): Promise<QueuedJob<T>[]>;
  /** One more try for a job that failed for good; how many were put back. */
  retry(name: string, id: string): Promise<number>;
};

/**
 * `onQueued` hears of each job queued, with the seconds until it may start:
 * on Cloudflare, where nothing polls, it schedules a wake-up for the
 * worker (see dispatcher.ts). It may hear of a job whose transaction later
 * rolls back; a wake-up with nothing to do costs one query.
 */
export function createJobQueue(
  db: Database,
  options: { onQueued?: (delaySeconds: number) => void } = {},
): JobQueue {
  const queued = (delaySeconds: number) => options.onQueued?.(delaySeconds);
  return {
    send: async (name, data, sendOptions = {}) => {
      const id = await insertJob(sendOptions.db ?? db, name, data, sendOptions);
      if (id) queued(sendOptions.startAfter ?? 0);
      return id;
    },
    getJobById: (name, id) => findJob(db, name, id),
    findJobs: <T>(name: string, filter?: { id?: string }) =>
      listJobs<T>(db, name, filter),
    retry: async (name, id) => {
      const count = await retryFailed(db, name, id);
      if (count) queued(0);
      return count;
    },
  };
}

export type StripeEventJob = { eventId: string };

export class EmailEnqueueError extends Error {
  constructor(
    message:
      | "Invalid email job payload"
      | "Cannot enqueue expired email"
      | "Email enqueue failed",
  ) {
    super(message);
    this.name = "EmailEnqueueError";
  }
}

/** Long enough to gather a burst of sales into one recount. */
const RECOUNT_AFTER_SECONDS = 5 * 60;

/**
 * Asks for a workspace's usage to be measured again soon, after a payment,
 * refund, dispute or review changed it. While one recount waits, more
 * requests join it. Pass transactionDb(tx) to queue it with the change.
 */
export async function queueUsageRecount(
  queue: JobQueue,
  workspaceId: string,
  options: { db?: Executor } = {},
): Promise<void> {
  await queue.send(
    jobs.usageRecount.name,
    { workspaceId },
    {
      ...options,
      singletonKey: workspaceId,
      startAfter: RECOUNT_AFTER_SECONDS,
    },
  );
}

/**
 * Asks for a workspace's held sales to be credited, once it has paid.
 * Pass transactionDb(tx) to queue it with the payment that unlocked it.
 */
export async function queueBillingResume(
  queue: JobQueue,
  workspaceId: string,
  options: { db?: Executor } = {},
): Promise<void> {
  await queue.send(
    jobs.billingResume.name,
    { workspaceId },
    { ...options, singletonKey: workspaceId },
  );
}

/**
 * Asks for a workspace's unpaid fees to be tried on the card its owner just
 * saved. Pass transactionDb(tx) to queue it with the event that said so.
 */
export async function queueBillingCard(
  queue: JobQueue,
  workspaceId: string,
  options: { db?: Executor } = {},
): Promise<void> {
  await queue.send(
    jobs.billingCard.name,
    { workspaceId },
    { ...options, singletonKey: workspaceId },
  );
}

/**
 * Queues an email, dropped unsent if it can't go out before its links
 * expire. Pass transactionDb(tx) when the caller also writes data.
 */
export async function enqueueEmail(
  queue: JobQueue,
  input: Email,
  options: { db?: Executor } = {},
): Promise<void> {
  const parsed = jobs.email.payload.safeParse(input);
  if (!parsed.success) throw new EmailEnqueueError("Invalid email job payload");
  const keepUntil = new Date(parsed.data.expiresAt);
  if (keepUntil.getTime() - Date.now() < 1000)
    throw new EmailEnqueueError("Cannot enqueue expired email");
  try {
    const id = await queue.send(jobs.email.name, parsed.data, {
      ...options,
      keepUntil,
    });
    if (!id) throw new Error("Missing job id");
  } catch {
    throw new EmailEnqueueError("Email enqueue failed");
  }
}
