import {
  type Database,
  importedCustomers,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import { and, count, eq, sql } from "drizzle-orm";
import { canWaitForPayment } from "../customer-status.ts";
import { readableMoney } from "./balance-plan.ts";

/** Not linked to anyone in Stripe yet. */
const unlinked = sql`${importedCustomers.activationStatus} not in ('active', 'queued')`;

export async function connectorReviewCounts(
  db: Database,
  item: MigrationConnector,
) {
  const scope = and(
    eq(migrationConnectorRecords.workspaceId, item.workspaceId),
    eq(migrationConnectorRecords.connectorId, item.id),
  );
  const [customers] = await db
    .select({
      importedCustomers: count(),
      activeCustomers: count(
        sql`case when ${importedCustomers.activationStatus} = 'active' then 1 end`,
      ),
      queuedCustomers: count(
        sql`case when ${importedCustomers.activationStatus} = 'queued' then 1 end`,
      ),
      pendingReviewCustomers: count(
        sql`case when ${unlinked} and not ((${importedCustomers.awaitingFirstPayment} or ${importedCustomers.noLongerPaying}) and ${canWaitForPayment}) then 1 end`,
      ),
      awaitingPaymentCustomers: count(
        sql`case when ${unlinked} and ${canWaitForPayment} and ${importedCustomers.awaitingFirstPayment} then 1 end`,
      ),
      cancelledCustomers: count(
        sql`case when ${unlinked} and ${canWaitForPayment} and ${importedCustomers.noLongerPaying} then 1 end`,
      ),
    })
    .from(migrationConnectorRecords)
    .innerJoin(
      importedCustomers,
      and(
        eq(importedCustomers.workspaceId, item.workspaceId),
        eq(importedCustomers.source, item.source),
        eq(importedCustomers.sourceAccount, item.sourceAccount ?? ""),
        eq(importedCustomers.externalId, migrationConnectorRecords.externalId),
        eq(importedCustomers.livemode, item.livemode),
        item.cutoverAt
          ? eq(importedCustomers.cutoverAt, item.cutoverAt)
          : sql`false`,
      ),
    )
    .where(and(scope, eq(migrationConnectorRecords.kind, "customer")));
  const [commissions] = await db
    .select({ total: count() })
    .from(migrationConnectorRecords)
    .where(
      and(
        scope,
        eq(migrationConnectorRecords.kind, "commission"),
        sql`(${migrationConnectorRecords.data}->>'status' = 'unknown' or (
          ${migrationConnectorRecords.data}->>'status' in ('payable', 'held') and not (${readableMoney})
        ))`,
      ),
    );
  return {
    importedCustomers: customers?.importedCustomers ?? 0,
    activeCustomers: customers?.activeCustomers ?? 0,
    queuedCustomers: customers?.queuedCustomers ?? 0,
    pendingReviewCustomers: customers?.pendingReviewCustomers ?? 0,
    awaitingPaymentCustomers: customers?.awaitingPaymentCustomers ?? 0,
    cancelledCustomers: customers?.cancelledCustomers ?? 0,
    unverifiedCommissions: commissions?.total ?? 0,
  };
}
