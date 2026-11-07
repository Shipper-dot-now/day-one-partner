import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords as records,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";

const commissions = (item: MigrationConnector) =>
  and(eq(records.connectorId, item.id), eq(records.kind, "commission"));

/**
 * Dating a source's commissions (owed now, pending until a date, or held)
 * rewrites their status. This keeps the status the source gave as
 * `sourceStatus` and puts it back before dating, so dating can run again
 * (when balances are updated after the switch) with the same result.
 * `clearDueAt` drops a date the dating worked out, for a source that
 * gives none of its own.
 */
export async function restoreSourceStatus(
  tx: Executor,
  item: MigrationConnector,
  options: { clearDueAt: boolean },
) {
  const data = options.clearDueAt
    ? sql`(${records.data} - 'dueAt')`
    : sql`${records.data}`;
  const status = sql`coalesce(${records.data}->'sourceStatus', ${records.data}->'status')`;
  await tx
    .update(records)
    .set({
      data: sql`jsonb_set(${data}, '{status}', ${status}) || jsonb_build_object('sourceStatus', ${status})`,
    })
    .where(and(commissions(item), sql`${records.data} ? 'status'`));
}

/**
 * Commissions dated before statuses were kept: their status is the dated
 * one and can't be restored. Their balances were imported under today's
 * rules already, so they're left as they are.
 */
export async function datedWithoutSourceStatus(
  tx: Executor,
  item: MigrationConnector,
) {
  const [found] = await tx
    .select({ id: records.id })
    .from(records)
    .where(
      and(
        commissions(item),
        sql`${records.data} ? 'dueAt' and not ${records.data} ? 'sourceStatus'`,
      ),
    )
    .limit(1);
  return Boolean(found);
}
