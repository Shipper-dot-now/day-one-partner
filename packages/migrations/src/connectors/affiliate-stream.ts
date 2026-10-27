import { type Database, migrationConnectorRecords as records } from "@dop/db";
import { and, countDistinct, desc, eq, inArray, sql } from "drizzle-orm";

/** A bounded live preview; one promoter can belong to several campaigns. */
export async function connectorAffiliateStream(
  db: Database,
  scope: { workspaceId: string; id: string },
) {
  const where = and(
    eq(records.workspaceId, scope.workspaceId),
    eq(records.connectorId, scope.id),
  );
  const promoterId = sql<string>`${records.data}->>'id'`;
  const name = sql<string>`max(${records.data}->'promoter'->>'name')`;
  const recent = await db
    .select({ id: promoterId, name })
    .from(records)
    .where(and(where, eq(records.kind, "promoter")))
    .groupBy(promoterId)
    .orderBy(desc(sql`max(${records.id}::text)`))
    .limit(5);
  if (!recent.length) return [];
  const ids = recent.map((r) => r.id);
  const owner = sql<string>`${records.data}->>'promoterId'`;
  const referrer = sql<string>`${records.data}->'profile'->>'promoterId'`;
  const [customers, totals] = await Promise.all([
    db
      .select({ id: referrer, total: countDistinct(records.externalId) })
      .from(records)
      .where(and(where, eq(records.kind, "customer"), inArray(referrer, ids)))
      .groupBy(referrer),
    db
      .select({
        id: owner,
        currency: sql<string>`${records.data}->>'currency'`,
        amount: sql<string>`coalesce(sum((${records.data}->>'amount')::numeric) filter (where ${records.data}->>'status' = 'payable'),0)`,
        held: sql<string>`coalesce(sum((${records.data}->>'amount')::numeric) filter (where ${records.data}->>'status' = 'held'),0)`,
      })
      .from(records)
      .where(
        and(
          where,
          eq(records.kind, "commission"),
          inArray(owner, ids),
          sql`${records.data}->>'status' in ('payable','held') and ${records.data}->>'currency' ~ '^[A-Z]{3}$' and ${records.data}->>'amount' ~ '^[0-9]+$'`,
        ),
      )
      .groupBy(owner, sql`${records.data}->>'currency'`),
  ]);
  return recent.map((row) => ({
    ...row,
    customers: customers.find((r) => r.id === row.id)?.total ?? 0,
    totals: totals
      .filter((r) => r.id === row.id)
      .map(({ currency, amount, held }) => ({ currency, amount, held })),
  }));
}
