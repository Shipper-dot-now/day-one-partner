import {
  commissions,
  type Database,
  ledgerEntries,
  providerEvents,
  referrals,
} from "@dop/db";
import { and, asc, eq, inArray, isNotNull, lt, notExists } from "drizzle-orm";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a processed event is kept. Everything that reads stored events
 * looks back less than this: the billing recount reads the last 3 months
 * and the weeks after them (about 130 days), and late referrals, refunds
 * and disputes find their payment's events within days. Events held while
 * a workspace hadn't paid count from when they were processed, not when
 * they arrived. Stripe redelivers for 3 days only, so the idempotency key
 * is long safe by then. See docs/jobs.md.
 */
export const PROVIDER_EVENT_RETENTION_DAYS = 180;
/** Rows deleted per statement, so none runs long or holds many locks. */
export const PRUNE_BATCH_SIZE = 500;
/** Statements per run: 50,000 rows, within what one Worker run can do. */
export const PRUNE_MAX_BATCHES = 100;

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
 * Deletes processed events older than the retention, oldest first, in
 * batches; returns how many went. Kept for good:
 * - events not processed yet (waiting, held for an unpaid workspace, or
 *   failing), which still have to be acted on;
 * - events a ledger entry, commission or referral points at: they're the
 *   audit trail, and the ledger can't be updated to forget one.
 */
export async function pruneProviderEvents(
  db: Database,
  now: Date,
): Promise<{ deleted: number; more: boolean }> {
  const cutoff = new Date(
    now.getTime() - PROVIDER_EVENT_RETENTION_DAYS * DAY_MS,
  );
  const floor = uuidV7Floor(cutoff);
  let deleted = 0;
  for (let batch = 0; batch < PRUNE_MAX_BATCHES; batch += 1) {
    const old = db
      .select({ id: providerEvents.id })
      .from(providerEvents)
      .where(
        and(
          lt(providerEvents.id, floor),
          isNotNull(providerEvents.processedAt),
          lt(providerEvents.processedAt, cutoff),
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
  }
  return { deleted, more: true };
}
