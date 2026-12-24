import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";

// Capture commission evidence independently of when Stripe identity becomes known.
export async function sourceHistory(
  tx: Executor,
  item: MigrationConnector,
  customer: { externalId: string; programKey: string },
) {
  const historyScope = and(
    eq(migrationConnectorRecords.connectorId, item.id),
    eq(migrationConnectorRecords.kind, "commission"),
    eq(migrationConnectorRecords.programKey, customer.programKey),
    sql`${migrationConnectorRecords.data}->>'customerId' = ${customer.externalId}`,
    sql`(${migrationConnectorRecords.data}->>'paidAt' is null or (${migrationConnectorRecords.data}->>'paidAt')::timestamptz <= ${item.cutoverAt?.toISOString()})`,
  );
  const [history] = await tx
    .select({
      count: sql<number>`count(distinct ${migrationConnectorRecords.data}->>'paymentId')::integer`,
      first: sql<
        string | null
      >`min((${migrationConnectorRecords.data}->>'paidAt')::timestamptz)::text`,
      uncertain: sql<number>`count(*) filter (where ${migrationConnectorRecords.data}->>'countsForHistory' is distinct from 'true' or ${migrationConnectorRecords.data}->>'paymentId' is null or ${migrationConnectorRecords.data}->>'paidAt' is null)::integer`,
    })
    .from(migrationConnectorRecords)
    .where(historyScope);

  const [invalid] = await tx
    .select({ id: migrationConnectorRecords.id })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "configuration"),
        sql`${migrationConnectorRecords.externalId} like 'invalid:commission%'`,
      ),
    )
    .limit(1);
  const known =
    item.source === "rewardful" && history?.uncertain === 0 && !invalid;
  return {
    historyKnown: known,
    commissionedPayments: known ? history.count : null,
    firstPaidAt: known && history.first ? new Date(history.first) : null,
    historyEvidence: known
      ? "Complete source API commission history, deduplicated by payment ID."
      : null,
  };
}
