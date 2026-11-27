import {
  type Database,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, eq, sql } from "drizzle-orm";
import { checkFirstpromoterBalances } from "./firstpromoter-balances.ts";
import { settleFirstpromoterCurrency } from "./firstpromoter-currency.ts";
import { dateFirstpromoterCommissions } from "./firstpromoter-due.ts";
import { dateRewardfulCommissions } from "./rewardful-due.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";
export async function reconcileSourceSnapshot(
  deps: { db: Database; boss: JobQueue },
  item: MigrationConnector,
) {
  await deps.db.transaction(async (tx) => {
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    if (item.source === "firstpromoter") {
      await settleFirstpromoterCurrency(tx, item);
      await checkFirstpromoterBalances(tx, item);
    }
    await tx.execute(sql`update migration_connector_records c set
      data = jsonb_set(c.data, '{status}', case when exists (
        select 1 from migration_connector_records p where p.connector_id = c.connector_id and p.kind = 'payout'
        and p.data->>'status' = 'paid' and (p.data->'commissionIds') ? c.external_id
      ) then '"paid"'::jsonb else '"unknown"'::jsonb end),
      issues = case when exists (
        select 1 from migration_connector_records p where p.connector_id = c.connector_id and p.kind = 'payout'
        and p.data->>'status' = 'paid' and (p.data->'commissionIds') ? c.external_id
      ) then '{}'::text[] else array['This commission is reserved by an in-flight payout. Reconcile it before importing its balance.'] end
      where c.connector_id = ${item.id} and c.workspace_id = ${item.workspaceId} and c.kind = 'commission' and exists (
        select 1 from migration_connector_records p where p.connector_id = c.connector_id and p.kind = 'payout'
        and p.data->>'status' in ('paid','processing','unknown') and (p.data->'commissionIds') ? c.external_id
      )`);
    await tx
      .update(migrationConnectorRecords)
      .set({
        data: sql`jsonb_set(${migrationConnectorRecords.data}, '{status}', '"unknown"'::jsonb)`,
        issues: [
          "This commission has incomplete money or payment-date evidence. Reconcile it before importing its balance.",
        ],
      })
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, item.id),
          eq(migrationConnectorRecords.kind, "commission"),
          sql`${migrationConnectorRecords.data}->>'status' in ('payable','held') and (coalesce(${migrationConnectorRecords.data}->>'amount', '') !~ '^-?[0-9]+$' or coalesce(${migrationConnectorRecords.data}->>'currency', '') !~ '^[A-Z]{3}$' or coalesce(${migrationConnectorRecords.data}->>'createdAt', ${migrationConnectorRecords.data}->>'paidAt') is null)`,
        ),
      );
    await tx.execute(
      sql`update migration_connector_records c set data = jsonb_set(c.data, '{status}', '"unknown"'::jsonb), issues = array['A source commission or payout record could not be read. Reconcile the preserved records before importing balances.'] where c.connector_id = ${item.id} and c.workspace_id = ${item.workspaceId} and c.kind = 'commission' and c.data->>'status' in ('payable','held') and exists (select 1 from migration_connector_records r where r.connector_id = c.connector_id and r.kind = 'configuration' and (r.external_id like 'invalid:commission%' or r.external_id like 'invalid:payout%'))`,
    );
    // Last, once every commission's status is settled.
    if (item.source === "firstpromoter")
      await dateFirstpromoterCommissions(tx, item);
    if (item.source === "rewardful") await dateRewardfulCommissions(tx, item);
    await enqueueConnector({ tx, boss: deps.boss }, current, {
      phase: "prepare",
      cursor: null,
      fingerprint: null,
    });
  });
}
