import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { canonicalFingerprint } from "./stable-terms.ts";

/**
 * The money an approved switch would write, per affiliate: payable and held
 * totals by currency, and whether that affiliate's balance is held back for
 * review. Other record changes don't alter what the user approved.
 */
export async function balanceFingerprint(
  tx: Executor,
  item: MigrationConnector,
) {
  const data = migrationConnectorRecords.data;
  // Summaries have no cutover yet; the final read excludes later commissions.
  const beforeCutover = item.cutoverAt
    ? sql`coalesce(${data}->>'createdAt', ${data}->>'paidAt')::timestamptz <= ${item.cutoverAt.toISOString()}`
    : sql`true`;
  const counted = sql`${data}->>'status' in ('payable','held') and ${data}->>'amount' ~ '^[0-9]+$' and ${data}->>'currency' ~ '^[A-Z]{3}$' and ${beforeCutover}`;
  const groups = await tx
    .select({
      program: migrationConnectorRecords.programKey,
      promoter: sql<string>`${data}->>'promoterId'`,
      blocked: sql<boolean>`bool_or(${data}->>'status' = 'unknown' or cardinality(${migrationConnectorRecords.issues}) > 0)`,
      totals: sql<string>`coalesce(string_agg(case when ${counted} then (${data}->>'currency') || ':' || (${data}->>'status') || ':' || (${data}->>'amount') end, ',' order by ${data}->>'currency', ${data}->>'status', (${data}->>'amount')::numeric), '')`,
    })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.workspaceId, item.workspaceId),
        eq(migrationConnectorRecords.kind, "commission"),
      ),
    )
    .groupBy(migrationConnectorRecords.programKey, sql`${data}->>'promoterId'`)
    .orderBy(migrationConnectorRecords.programKey, sql`${data}->>'promoterId'`);
  return canonicalFingerprint(
    groups.map((group) => ({ ...group, totals: sum(group.totals) })),
  );
}

function sum(parts: string) {
  const totals = new Map<string, bigint>();
  for (const part of parts ? parts.split(",") : []) {
    const [currency, status, amount] = part.split(":");
    const key = `${currency}:${status}`;
    totals.set(key, (totals.get(key) ?? 0n) + BigInt(amount ?? "0"));
  }
  return [...totals].map(([key, amount]) => `${key}:${amount}`);
}
