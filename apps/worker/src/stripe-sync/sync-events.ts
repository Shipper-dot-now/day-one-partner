import {
  type Database,
  type StripeConnection,
  stripeConnections,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import type { JobQueue } from "@dop/queue";
import {
  createStripeClient,
  recordStripeEvent,
  revokeConnection,
  type Stripe,
  stripeErrorKind,
  type TokenCipher,
} from "@dop/stripe";
import { and, eq, min } from "drizzle-orm";
import { nextPollAt } from "./poll.ts";
import {
  connectionScope,
  type EventStream,
  recoverEvents,
} from "./recovery.ts";

/** Enough to clear a backlog over a few runs without one run hogging a worker. */
const MAX_EVENTS_PER_RUN = 1_000;

export type SyncDeps = {
  db: Database;
  boss: JobQueue;
  cipher: TokenCipher;
  logger: Logger;
  /** Tests swap in a fake Stripe. */
  client?: ((apiKey: string) => Stripe) | undefined;
  now?: (() => Date) | undefined;
};

export type SyncOutcome =
  | { status: "skipped" }
  | { status: "revoked" }
  | { status: "recovering"; events: 0 }
  | { status: "synced"; events: number };

/**
 * Events after the cursor, oldest first. Without a usable cursor (a new
 * connection whose account had no events yet, or one idle past Stripe's
 * 30-day event retention) it discovers retained events since connection.
 */
async function eventsAfter(
  db: Database,
  stripe: Stripe,
  connection: StripeConnection,
): Promise<EventStream | null> {
  if (connection.eventsCursor && !connection.eventsRecoveryCursor) {
    try {
      // With ending_before, stripe-node pages forward in time, oldest first.
      const stream = stripe.events.list({
        ending_before: connection.eventsCursor,
        limit: 100,
      });
      await stream;
      return { events: stream };
    } catch (error) {
      if (stripeErrorKind(error) !== "resource_missing") throw error;
    }
  }
  return recoverEvents({ db, stripe, connection });
}

/** An old key's rejection must not disconnect a replacement saved meanwhile. */
function revokeRejectedKey(
  db: Database,
  connection: StripeConnection,
  at: Date,
) {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ id: stripeConnections.id })
      .from(stripeConnections)
      .where(connectionScope(connection))
      .for("update");
    if (!current) return false;
    return revokeConnection(tx, {
      by: { workspaceId: connection.workspaceId },
      livemode: connection.livemode,
      reason: "key_rejected",
      at,
    });
  });
}

/**
 * Fetches a restricted-key connection's new events and records each one,
 * moving the cursor in the same transaction: a crash resumes exactly where
 * it stopped, and an event fetched twice is stored once. A key the company
 * deleted or rolled ends the connection instead of failing every minute.
 */
export async function syncKeyConnection(
  deps: SyncDeps,
  connectionId: string,
): Promise<SyncOutcome> {
  const { db, boss, cipher, now = () => new Date() } = deps;
  const [connection] = await db
    .select()
    .from(stripeConnections)
    .where(eq(stripeConnections.id, connectionId));
  if (connection?.status !== "active" || !connection.apiKeyCiphertext) {
    return { status: "skipped" };
  }

  const stripe = (deps.client ?? createStripeClient)(
    cipher.decrypt(connection.apiKeyCiphertext),
  );
  const thisConnection = connectionScope(connection);
  let recorded = 0;
  try {
    const stream = await eventsAfter(db, stripe, connection);
    if (!stream) return { status: "recovering", events: 0 };
    for await (const event of stream.events) {
      await db.transaction(async (tx) => {
        await recordStripeEvent(tx, {
          boss,
          event,
          stripeAccountId: connection.stripeAccountId,
        });
        const updated = await tx
          .update(stripeConnections)
          .set({
            eventsCursor: event.id,
            eventsSyncedAt: now(),
            eventsActiveAt: now(),
            eventsRecoveryCursor: null,
            eventsRecoveryReady: false,
          })
          .where(thisConnection)
          .returning({ id: stripeConnections.id });
        if (!updated.length)
          throw new Error("Stripe connection changed during sync");
      });
      recorded += 1;
      if (recorded >= MAX_EVENTS_PER_RUN) break;
    }
  } catch (error) {
    if (stripeErrorKind(error) !== "authentication") throw error;
    if (!(await revokeRejectedKey(db, connection, now()))) {
      return { status: "skipped" };
    }
    deps.logger.warn(
      { connectionId },
      "stripe key rejected; connection revoked",
    );
    return { status: "revoked" };
  }
  // Busy accounts are fetched each minute, quiet ones less often (poll.ts).
  const at = now();
  const lastActive = recorded > 0 ? at : latestActivity(connection);
  await db
    .update(stripeConnections)
    .set({
      ...(recorded === 0 ? { eventsSyncedAt: at } : {}),
      eventsNextSyncAt: nextPollAt(at, lastActive),
    })
    .where(thisConnection);
  return { status: "synced", events: recorded };
}

/** A new key counts as active: its owner is likely testing it. */
function latestActivity(connection: StripeConnection): Date {
  const { eventsActiveAt, connectedAt } = connection;
  return eventsActiveAt && eventsActiveAt > connectedAt
    ? eventsActiveAt
    : connectedAt;
}

const activeKeys = and(
  eq(stripeConnections.method, "restricted_key"),
  eq(stripeConnections.status, "active"),
);

/**
 * The restricted-key connections that should be fetched now, and when the
 * earliest of the rest will be (null when there are no connections).
 */
export async function dueKeyConnections(
  db: Database,
  now: Date,
): Promise<{ due: string[]; nextAt: Date | null }> {
  const rows = await db
    .select({
      id: stripeConnections.id,
      nextAt: stripeConnections.eventsNextSyncAt,
    })
    .from(stripeConnections)
    .where(activeKeys);
  const due = rows.filter((row) => row.nextAt <= now).map((row) => row.id);
  const later = rows.filter((row) => row.nextAt > now).map((row) => row.nextAt);
  const nextAt = later.length
    ? new Date(Math.min(...later.map((date) => date.getTime())))
    : null;
  return { due, nextAt };
}

/** The earliest time any restricted-key connection is next due, if any. */
export async function earliestKeySync(db: Database): Promise<Date | null> {
  const [row] = await db
    .select({ at: min(stripeConnections.eventsNextSyncAt) })
    .from(stripeConnections)
    .where(activeKeys);
  return row?.at ?? null;
}
