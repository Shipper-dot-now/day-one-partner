import type { Executor, MigrationConnector } from "@dop/db";
import { sql } from "drizzle-orm";
import { CONVERTED_SALE } from "./provider-firstpromoter-commissions.ts";

/**
 * FirstPromoter keeps every commission in the account's one currency,
 * whatever the customer paid in: on a sale it converted, the commission is
 * its rate of the converted amount. Its API never names that currency, so
 * each commission is read with a currency only when its sale wasn't
 * converted. Once every commission is in, the account's currency is the one
 * those unconverted sales share, and the commissions on converted sales
 * take it. With no unconverted sale, or more than one currency among them,
 * nothing is assumed and they stay unknown.
 *
 * It names the currency only: each promoter's commissions must still add up
 * to FirstPromoter's own balance before any of it imports.
 */
export async function settleFirstpromoterCurrency(
  tx: Executor,
  item: MigrationConnector,
): Promise<void> {
  await tx.execute(sql`
    with known as (
      select distinct data->>'currency' as currency
      from migration_connector_records
      where connector_id = ${item.id} and kind = 'commission'
        and data->>'currency' is not null
    )
    update migration_connector_records c
    set data = c.data || jsonb_build_object(
        'currency', (select currency from known),
        'issues', coalesce((
          select jsonb_agg(issue)
          from jsonb_array_elements_text(
            case when jsonb_typeof(c.data->'issues') = 'array'
              then c.data->'issues' else '[]'::jsonb end
          ) issue
          where issue <> ${CONVERTED_SALE}
        ), '[]'::jsonb)),
      issues = array_remove(c.issues, ${CONVERTED_SALE})
    where c.connector_id = ${item.id} and c.workspace_id = ${item.workspaceId}
      and c.kind = 'commission' and c.data->>'currency' is null
      and (select count(*) from known) = 1`);
}
