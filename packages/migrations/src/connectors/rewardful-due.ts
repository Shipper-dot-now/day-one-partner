import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords as records,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { restoreSourceStatus } from "./source-status.ts";

/**
 * Rewardful's "pending" isn't waiting for anyone's approval: the commission
 * becomes due by itself at its `due_at`. One still ahead of the switch is
 * approved like a due one, so it imports pending until that date (see
 * balances.ts) rather than held. One past its date that Rewardful still
 * hasn't made due (held back by the campaign's minimum payout) stays held
 * for the company's review: paying it now could pay sooner than Rewardful.
 * It starts again from Rewardful's own statuses each time, so running it
 * again gives the same result.
 */
export async function dateRewardfulCommissions(
  tx: Executor,
  item: MigrationConnector,
) {
  await restoreSourceStatus(tx, item, { clearDueAt: false });
  const asOf = (item.cutoverAt ?? new Date()).toISOString();
  const data = records.data;
  await tx
    .update(records)
    .set({ data: sql`jsonb_set(${data}, '{status}', '"payable"')` })
    .where(
      and(
        eq(records.connectorId, item.id),
        eq(records.kind, "commission"),
        sql`${data}->>'status' = 'held' and cardinality(${records.issues}) = 0 and ${data}->>'amount' ~ '^[0-9]+$' and (${data}->>'amount')::numeric > 0 and (${data}->>'dueAt')::timestamptz > ${asOf}::timestamptz`,
      ),
    );
}
