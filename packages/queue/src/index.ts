import { type Email, emailSchema } from "@dop/email";
import { type SQL, sql } from "drizzle-orm";
import { type Db, PgBoss } from "pg-boss";
import { z } from "zod";

/** Every background job type, with the payload it carries. */
export const jobs = {
  migrationConnector: {
    name: "migration-connector",
    payload: z.object({
      connectorId: z.uuid(),
      step: z.number().int().nonnegative(),
      sourceRetries: z.number().int().nonnegative().default(0),
    }),
  },
  migrationCustomerActivation: {
    name: "migration-customer-activation",
    payload: z.object({
      customerId: z.uuid(),
      step: z.number().int().nonnegative(),
    }),
  },
  migrationUpload: {
    name: "migration-upload",
    payload: z.object({ uploadId: z.uuid() }),
  },
  migrationImport: {
    name: "migration-import",
    payload: z.object({
      importId: z.uuid(),
      phase: z.enum(["preview", "commit"]),
      cursor: z.number().int().nonnegative(),
    }),
  },
  email: { name: "email", payload: emailSchema },
  /** Act on one stored provider event (see the provider_events table). */
  stripeEvent: {
    name: "stripe-event",
    payload: z.object({ eventId: z.uuid() }),
  },
  /** Every minute: queue a fetch for each restricted-key connection. */
  stripeKeySyncDue: {
    name: "stripe-key-sync-due",
    payload: z.object({}),
  },
  /** Fetch one restricted-key connection's new events from Stripe. */
  stripeKeySync: {
    name: "stripe-key-sync",
    payload: z.object({ connectionId: z.uuid() }),
  },
  /** Daily: queue a check against Stripe for every connection. */
  reconcileDue: {
    name: "reconcile-due",
    payload: z.object({}),
  },
  /** Compare one connection's records with Stripe and fill any gaps. */
  reconcile: {
    name: "reconcile",
    payload: z.object({ connectionId: z.uuid() }),
  },
  /** Every 15 minutes: tell promoters about commissions they just earned. */
  commissionEmails: {
    name: "commission-emails",
    payload: z.object({}),
  },
  /** Daily: remind companies that promoters are waiting to be paid. */
  payoutReminders: {
    name: "payout-reminders",
    payload: z.object({}),
  },
  /** Act on one event from our own Stripe account (workspace billing). */
  billingEvent: {
    name: "billing-event",
    payload: z.object({ eventId: z.uuid() }),
  },
  /** Hourly: measure each workspace's usage this month. */
  billingUsage: {
    name: "billing-usage",
    payload: z.object({}),
  },
  /** Daily: add last month's usage fees to workspaces' invoices. */
  billingCharges: {
    name: "billing-charges",
    payload: z.object({}),
  },
} as const;

export type StripeEventJob = z.infer<typeof jobs.stripeEvent.payload>;

/**
 * Producers (the API) only enqueue; the worker also runs maintenance and
 * schedules. Both may create pg-boss's schema, under its own advisory lock.
 */
export function createBoss(
  connectionString: string,
  role: "producer" | "worker",
): PgBoss {
  const producer = role === "producer";
  return new PgBoss({
    connectionString,
    supervise: !producer,
    schedule: !producer,
    max: producer ? 2 : 10,
  });
}

/** Declares every queue with its retry policy. Idempotent; call on startup. */
export async function declareQueues(boss: PgBoss): Promise<void> {
  await declareMigrationQueues(boss);
  await boss.createQueue(jobs.email.name, {
    retryLimit: 12,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 300,
    expireInSeconds: 60,
    retentionSeconds: 48 * 60 * 60,
    deleteAfterSeconds: 3600,
  });
  await boss.createQueue(jobs.stripeEvent.name, {
    // Stripe events must not be dropped: back off up to ~10 minutes between
    // tries, for roughly a day, before the job fails for a human to inspect.
    retryLimit: 150,
    retryBackoff: true,
    retryDelayMax: 600,
  });
  // A missed run is caught up by the next one a minute later, so neither
  // queue retries, and `exclusive` keeps one queued-or-running job (per
  // connection, keyed by its id) so fetches never overlap.
  await boss.createQueue(jobs.stripeKeySyncDue.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  await boss.createQueue(jobs.stripeKeySync.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  // A failed check is recorded as a failed run and tried again tomorrow.
  await boss.createQueue(jobs.reconcileDue.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  await boss.createQueue(jobs.reconcile.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  // Notification sweeps pick up whatever an earlier run missed.
  await boss.createQueue(jobs.commissionEmails.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  await boss.createQueue(jobs.payoutReminders.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  // Subscription changes must not be lost: retried like Stripe events.
  await boss.createQueue(jobs.billingEvent.name, {
    retryLimit: 150,
    retryBackoff: true,
    retryDelayMax: 600,
  });
  await boss.createQueue(jobs.billingUsage.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  await boss.createQueue(jobs.billingCharges.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
}

async function declareMigrationQueues(boss: PgBoss) {
  const options = {
    retryLimit: 12,
    retryDelay: 5,
    retryBackoff: true,
    retryDelayMax: 60,
    heartbeatSeconds: 20,
  };
  await boss.createQueue(jobs.migrationUpload.name, {
    ...options,
    expireInSeconds: 86_400,
  });
  await boss.createQueue(jobs.migrationConnector.name, {
    ...options,
    expireInSeconds: 300,
  });
  await boss.createQueue(jobs.migrationCustomerActivation.name, {
    ...options,
    expireInSeconds: 300,
  });
  await boss.createQueue(jobs.migrationImport.name, {
    ...options,
    expireInSeconds: 300,
  });
}

type SqlExecutor = { execute: (query: SQL) => PromiseLike<Iterable<unknown>> };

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

/** Pass transactionDb(tx) when the caller also writes application data. */
export async function enqueueEmail(
  boss: PgBoss,
  input: Email,
  options: { db?: Db } = {},
): Promise<void> {
  const parsed = emailSchema.safeParse(input);
  if (!parsed.success) throw new EmailEnqueueError("Invalid email job payload");
  const retentionSeconds = Math.floor(
    (Date.parse(parsed.data.expiresAt) - Date.now()) / 1000,
  );
  if (retentionSeconds < 1)
    throw new EmailEnqueueError("Cannot enqueue expired email");
  try {
    const id = await boss.send(jobs.email.name, parsed.data, {
      ...options,
      retentionSeconds,
    });
    if (!id) throw new Error("Missing job id");
  } catch {
    throw new EmailEnqueueError("Email enqueue failed");
  }
}

/**
 * Lets pg-boss write through an open Drizzle transaction, so a job is
 * committed or rolled back together with the data it refers to: a stored
 * event can never lose its job, and a job never points at a rolled-back row.
 */
export function transactionDb(tx: SqlExecutor): Db {
  return {
    async executeSql(text, values = []) {
      const rows = await tx.execute(withParameters(text, values));
      return { rows: Array.from(rows) };
    },
  };
}

/** Rebuilds pg-boss's `$1`-style SQL as a parameterised Drizzle query. */
function withParameters(text: string, values: readonly unknown[]): SQL {
  const parts = text.split(/\$(\d+)/);
  return sql.join(
    parts.map((part, i) =>
      i % 2 === 0 ? sql.raw(part) : sql`${values[Number(part) - 1]}`,
    ),
  );
}

export type { PgBoss } from "pg-boss";
