import {
  type Database,
  type StripeConnection,
  stripeConnections,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import type { PgBoss } from "@dop/queue";
import {
  createStripeClient,
  recordStripeEvent,
  revokeConnection,
  type Stripe,
  stripeErrorKind,
  type TokenCipher,
} from "@dop/stripe";
import { and, eq } from "drizzle-orm";

/** Enough to clear a backlog over a few runs without one run hogging a worker. */
const MAX_EVENTS_PER_RUN = 1_000;

export type SyncDeps = {
  db: Database;
  boss: PgBoss;
  cipher: TokenCipher;
  logger: Logger;
  /** Tests swap in a fake Stripe. */
  client?: ((apiKey: string) => Stripe) | undefined;
  now?: (() => Date) | undefined;
};

export type SyncOutcome =
  | { status: "skipped" }
  | { status: "revoked" }
  | { status: "synced"; events: number };

/**
 * Events after the cursor, oldest first. Without a usable cursor (a new
 * connection whose account had no events yet, or one idle past Stripe's
 * 30-day event retention) it discovers retained events since connection.
 */
async function* eventsAfter(
  stripe: Stripe,
  connection: StripeConnection,
): AsyncGenerator<Stripe.Event> {
  if (connection.eventsCursor) {
    try {
      // With ending_before, stripe-node pages forward in time, oldest first.
      yield* stripe.events.list({
        ending_before: connection.eventsCursor,
        limit: 100,
      });
      return;
    } catch (error) {
      if (stripeErrorKind(error) !== "resource_missing") throw error;
    }
  }
  // eventsSyncedAt is the time of the fetch, not the events' creation time:
  // a partial recovery can still have older events waiting after that fetch.
  const since = connection.connectedAt;
  // Recovery scans all eligible retained pages once to find the oldest
  // events. Keep only one run's worth in memory; truncating the newest page
  // would advance past older events without ever recording them.
  const oldest: Stripe.Event[] = [];
  let next = 0;
  for await (const event of stripe.events.list({
    created: { gte: Math.floor(since.getTime() / 1000) },
    limit: 100,
  })) {
    oldest[next] = event;
    next = (next + 1) % MAX_EVENTS_PER_RUN;
  }
  yield* [...oldest.slice(next), ...oldest.slice(0, next)].reverse();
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
  const thisConnection = eq(stripeConnections.id, connectionId);
  let recorded = 0;
  try {
    for await (const event of eventsAfter(stripe, connection)) {
      await db.transaction(async (tx) => {
        await recordStripeEvent(tx, {
          boss,
          event,
          stripeAccountId: connection.stripeAccountId,
        });
        await tx
          .update(stripeConnections)
          .set({ eventsCursor: event.id, eventsSyncedAt: now() })
          .where(thisConnection);
      });
      recorded += 1;
      if (recorded >= MAX_EVENTS_PER_RUN) break;
    }
  } catch (error) {
    if (stripeErrorKind(error) !== "authentication") throw error;
    await revokeConnection(db, {
      by: { workspaceId: connection.workspaceId },
      livemode: connection.livemode,
      reason: "key_rejected",
      at: now(),
    });
    deps.logger.warn(
      { connectionId },
      "stripe key rejected; connection revoked",
    );
    return { status: "revoked" };
  }
  if (recorded === 0) {
    await db
      .update(stripeConnections)
      .set({ eventsSyncedAt: now() })
      .where(thisConnection);
  }
  return { status: "synced", events: recorded };
}

/** The restricted-key connections that should be fetched now. */
export async function dueKeyConnections(db: Database): Promise<string[]> {
  const rows = await db
    .select({ id: stripeConnections.id })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.method, "restricted_key"),
        eq(stripeConnections.status, "active"),
      ),
    );
  return rows.map((row) => row.id);
}
