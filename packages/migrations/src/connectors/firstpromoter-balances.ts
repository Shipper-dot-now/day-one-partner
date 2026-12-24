import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords as records,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";

const MISMATCH =
  "FirstPromoter reports a different unpaid balance for this promoter than their commissions add up to. Reconcile it before importing their balance.";

// A saved snapshot may predate the configuration warning. Recheck the
// source status before dating when an owner previews or applies an update.
function balanceMismatches(item: MigrationConnector) {
  return sql`
    with campaigns as (
      select data->>'promoterId' as promoter, program_key,
        sum((data->>'amount')::numeric) as amount
      from migration_connector_records
      where connector_id = ${item.id} and workspace_id = ${item.workspaceId} and kind = 'commission'
        and coalesce(data->>'sourceStatus', data->>'status') = 'payable' and data->>'amount' ~ '^-?[0-9]+$'
      group by 1, 2
    ), owed as (
      select promoter, sum(amount) as amount from campaigns group by promoter
    ), reported as (
      select data->'original'->>'promoter_id' as promoter,
        (data->'original'->>'current_balance')::numeric as amount,
        data->'original'->'due_by_campaign' as due
      from migration_connector_records
      where connector_id = ${item.id} and workspace_id = ${item.workspaceId} and kind = 'configuration'
        and external_id like 'balance:%'
    ), mismatched as (
      select coalesce(owed.promoter, reported.promoter) as promoter
      from owed full join reported on reported.promoter = owed.promoter
      where coalesce(owed.amount, 0) is distinct from reported.amount
      union
      select reported.promoter
      from reported
      cross join lateral jsonb_each_text(nullif(reported.due, 'null'::jsonb)) due
      left join campaigns c on c.promoter = reported.promoter and c.program_key = due.key
      where due.value::numeric > 0 and due.value::numeric > coalesce(c.amount, 0)
    )`;
}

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
  await tx.execute(sql`${balanceMismatches(item)}, flagged as (
      update migration_connector_records b
      set issues = array_append(array_remove(b.issues, ${MISMATCH}), ${MISMATCH})
      where b.connector_id = ${item.id} and b.workspace_id = ${item.workspaceId}
        and b.kind = 'configuration' and b.external_id like 'balance:%'
        and b.data->'original'->>'current_balance' is not null
        and b.data->'original'->>'promoter_id' in (select promoter from mismatched)
    )
    update migration_connector_records c
    set data = jsonb_set(c.data, '{status}', '"unknown"'::jsonb),
      issues = array[${MISMATCH}]
    where c.connector_id = ${item.id} and c.workspace_id = ${item.workspaceId}
      and c.kind = 'commission' and c.data->>'status' in ('payable', 'held')
      and c.data->>'promoterId' in (select promoter from mismatched)`);
}

// A reported balance can be unresolved even if there is no unpaid row to flag.
export function unmatchedBalances(tx: Executor, item: MigrationConnector) {
  if (item.source !== "firstpromoter") return [];
  return tx
    .select({
      promoter: sql<string>`${records.data}->'original'->>'promoter_id'`,
      amount: sql<string>`${records.data}->'original'->>'current_balance'`,
      due: sql`${records.data}->'original'->'due_by_campaign'`,
    })
    .from(records)
    .where(
      and(
        eq(records.connectorId, item.id),
        eq(records.workspaceId, item.workspaceId),
        eq(records.kind, "configuration"),
        sql`${records.externalId} like 'balance:%' and (
          cardinality(${records.issues}) > 0 or (
            ${records.data}->'original'->>'current_balance' is not null and
            ${records.data}->'original'->>'promoter_id' in (${balanceMismatches(item)} select promoter from mismatched)
          )
        )`,
      ),
    )
    .orderBy(records.externalId);
}
