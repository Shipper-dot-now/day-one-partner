import type { Executor, MigrationConnector } from "@dop/db";
import { sql } from "drizzle-orm";

const MISMATCH =
  "FirstPromoter reports a different unpaid balance for this promoter than their commissions add up to. Reconcile it before importing their balance.";

/**
 * FirstPromoter reports what each promoter is owed (approved, unpaid cash).
 * Their commissions must add up to exactly that, or none of their balance
 * imports: a commission we missed or misread can't become a wrong payout.
 * A promoter it reported no balance for counts as a mismatch.
 */
export async function checkFirstpromoterBalances(
  tx: Executor,
  item: MigrationConnector,
): Promise<void> {
  await tx.execute(sql`
    with owed as (
      select data->>'promoterId' as promoter,
        sum((data->>'amount')::numeric) as amount
      from migration_connector_records
      where connector_id = ${item.id} and kind = 'commission'
        and data->>'status' = 'payable' and data->>'amount' ~ '^-?[0-9]+$'
      group by 1
    ), reported as (
      select data->'original'->>'promoter_id' as promoter,
        (data->'original'->>'current_balance')::numeric as amount
      from migration_connector_records
      where connector_id = ${item.id} and kind = 'configuration'
        and external_id like 'balance:%'
    ), mismatched as (
      select coalesce(owed.promoter, reported.promoter) as promoter
      from owed full join reported on reported.promoter = owed.promoter
      where coalesce(owed.amount, 0) is distinct from reported.amount
    )
    update migration_connector_records c
    set data = jsonb_set(c.data, '{status}', '"unknown"'::jsonb),
      issues = array[${MISMATCH}]
    where c.connector_id = ${item.id} and c.workspace_id = ${item.workspaceId}
      and c.kind = 'commission' and c.data->>'status' in ('payable', 'held')
      and c.data->>'promoterId' in (select promoter from mismatched)`);
}
