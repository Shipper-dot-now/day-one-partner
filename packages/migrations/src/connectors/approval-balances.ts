import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { owedBy, pendingAt } from "./balance-plan.ts";
import { unmatchedBalances } from "./firstpromoter-balances.ts";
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
  const counted = owedBy(item.cutoverAt);
  // A new pending sale can offset a clawback in the total while reducing
  // what can be paid today. Include the same due dates as posting.
  const part = sql`case when ${pendingAt(item.cutoverAt ?? new Date())} then 'pending@' || extract(epoch from (${data}->>'dueAt')::timestamptz)::text else ${data}->>'status' end`;
  const groups = await tx
    .select({
      program: migrationConnectorRecords.programKey,
      promoter: sql<string>`${data}->>'promoterId'`,
      blocked: sql<boolean>`bool_or(${data}->>'status' = 'unknown' or cardinality(${migrationConnectorRecords.issues}) > 0)`,
      totals: sql<string>`coalesce(string_agg(case when ${counted} then (${data}->>'currency') || ':' || (${part}) || ':' || (${data}->>'amount') end, ',' order by ${data}->>'currency', ${data}->>'status', (${data}->>'amount')::numeric), '')`,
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
  const balances = groups.map((group) => ({
    ...group,
    totals: sum(group.totals),
  }));
  const unmatched = await unmatchedBalances(tx, item);
  return canonicalFingerprint(
    unmatched.length ? { balances, unmatched } : balances,
  );
}

function sum(parts: string) {
  const totals = new Map<string, bigint>();
  for (const part of parts ? parts.split(",") : []) {
    const [currency, status, amount] = part.split(":");
    const key = `${currency}:${status}`;
    totals.set(key, (totals.get(key) ?? 0n) + BigInt(amount ?? "0"));
  }
  return [...totals].map(([key, amount]) => `${key}:${amount}`).sort();
}
