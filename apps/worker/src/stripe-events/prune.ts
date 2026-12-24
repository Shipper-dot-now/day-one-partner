import {
  commissions,
  type Database,
  ledgerEntries,
  providerEvents,
  referrals,
} from "@dop/db";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  notExists,
  notInArray,
  notLike,
  or,
} from "drizzle-orm";
import { handlersFor } from "./handlers.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a processed event nothing reads is kept: long past any use for
 * investigating, and Stripe redelivers an event for 3 days only. See
 * docs/jobs.md.
 */
export const PROVIDER_EVENT_RETENTION_DAYS = 180;
/** Rows deleted per statement, so none runs long or holds many locks. */
export const PRUNE_BATCH_SIZE = 500;
/** Statements per run: 50,000 rows, within what one Worker run can do. */
export const PRUNE_MAX_BATCHES = 100;

/** The providers whose events are pruned; our own billing's are few. */
const PRUNED_PROVIDERS = ["stripe", "paddle", "polar"] as const;
/**
 * Types read again after processing though no handler names them: late
 * refunds and disputes are found by these patterns (`applyEarlierTakeBacks`
 * and an imported customer's catch-up).
 */
const READ_AGAIN = ["refund.%", "charge.dispute.%"];

/**
 * The smallest UUIDv7 an event stored at `at` could have: its 48-bit
 * millisecond timestamp, then zeros. Ids are UUIDv7 (the column's default),
 * so they sort by when the row was stored and the primary key index finds
 * the old rows without scanning the table.
 */
export function uuidV7Floor(at: Date): string {
  const hex = at.getTime().toString(16).padStart(12, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-000000000000`;
}

/**
 * Events of a type nothing reads: no handler acts on it, and no later
 * payment, refund, referral, billing count or import looks one up. Most
 * of what a provider sends is like this (`invoice.updated`,
 * `payment_intent.created`), and it is most of the table.
 */
function neverRead() {
  return and(
    or(
      ...PRUNED_PROVIDERS.map((provider) =>
        and(
          eq(providerEvents.provider, provider),
          notInArray(providerEvents.type, Object.keys(handlersFor(provider))),
        ),
      ),
    ),
    ...READ_AGAIN.map((family) => notLike(providerEvents.type, family)),
  );
}

/** Each workspace's newest event, which "Check my setup" dates it by. */
async function newestPerWorkspace(db: Database): Promise<string[]> {
  const rows = await db
    .selectDistinctOn([providerEvents.workspaceId, providerEvents.livemode], {
      id: providerEvents.id,
    })
    .from(providerEvents)
    .where(isNotNull(providerEvents.workspaceId))
    .orderBy(
      providerEvents.workspaceId,
      providerEvents.livemode,
      desc(providerEvents.receivedAt),
    );
  return rows.map((row) => row.id);
}

/**
 * Deletes old processed events that nothing will read again, oldest
 * first, in batches; returns how many went. It only ever deletes an event
 * whose type no code reads, so no commission, refund, referral or bill can
 * come out differently for it, and handling one again would do nothing.
 * Also kept:
 * - events not processed yet (waiting, held for an unpaid workspace, or
 *   failing), which still have to be acted on;
 * - events a ledger entry, commission or referral points at: they're the
 *   audit trail, and the ledger can't be updated to forget one;
 * - each workspace's newest event, so "Check my setup" still knows events
 *   arrive.
 *
 * Each batch starts after the last row deleted, so a run walks the old
 * rows once however many are kept. It stops when `signal` aborts.
 */
export async function pruneProviderEvents(
  db: Database,
  now: Date,
  signal?: AbortSignal,
): Promise<{ deleted: number; more: boolean }> {
  const cutoff = new Date(
    now.getTime() - PROVIDER_EVENT_RETENTION_DAYS * DAY_MS,
  );
  const floor = uuidV7Floor(cutoff);
  const newest = await newestPerWorkspace(db);
  let deleted = 0;
  let after: string | null = null;
  for (let batch = 0; batch < PRUNE_MAX_BATCHES; batch += 1) {
    if (signal?.aborted) return { deleted, more: true };
    const old = db
      .select({ id: providerEvents.id })
      .from(providerEvents)
      .where(
        and(
          lt(providerEvents.id, floor),
          after ? gt(providerEvents.id, after) : undefined,
          isNotNull(providerEvents.processedAt),
          isNull(providerEvents.resumeAttemptedAt),
          lt(providerEvents.processedAt, cutoff),
          neverRead(),
          newest.length ? notInArray(providerEvents.id, newest) : undefined,
          notExists(
            db
              .select({ one: ledgerEntries.id })
              .from(ledgerEntries)
              .where(eq(ledgerEntries.providerEventId, providerEvents.id)),
          ),
          notExists(
            db
              .select({ one: commissions.id })
              .from(commissions)
              .where(eq(commissions.providerEventId, providerEvents.id)),
          ),
          notExists(
            db
              .select({ one: referrals.id })
              .from(referrals)
              .where(eq(referrals.providerEventId, providerEvents.id)),
          ),
        ),
      )
      .orderBy(asc(providerEvents.id))
      .limit(PRUNE_BATCH_SIZE);
    const gone = await db
      .delete(providerEvents)
      .where(inArray(providerEvents.id, old))
      .returning({ id: providerEvents.id });
    deleted += gone.length;
    if (gone.length < PRUNE_BATCH_SIZE) return { deleted, more: false };
    after = gone.reduce((last, row) => (row.id > last ? row.id : last), "");
  }
  return { deleted, more: true };
}
