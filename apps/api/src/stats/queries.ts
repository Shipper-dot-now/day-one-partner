import { conversionRate, type Day, type DayCount } from "@dop/core";
import { affiliates, clicks, type Database, referrals, user } from "@dop/db";
import { and, count, eq, gte, inArray, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/** Whose numbers: a workspace (optionally one program), or one affiliate. */
export type StatsScope =
  | { workspaceId: string; programId?: string | undefined }
  | { affiliateId: string };

export type StatsQuery = {
  scope: StatsScope;
  /** Referrals in Stripe's test or live mode, matching the environment. */
  livemode: boolean;
  timeZone: string;
  from: Day;
  since: Date;
};

type Table = typeof clicks | typeof referrals;

function localDayOf(table: Table, timeZone: string): SQL<string> {
  return sql<string>`to_char(${table.createdAt} at time zone ${timeZone}, 'YYYY-MM-DD')`;
}

/**
 * Whether a timestamp falls in the query's days. The timestamp bound is
 * coarse but plain to compare (and indexable); the day bound is exact.
 */
export function inWindow(
  column: AnyPgColumn,
  query: StatsQuery,
): SQL | undefined {
  return and(
    gte(column, query.since),
    sql`to_char(${column} at time zone ${query.timeZone}, 'YYYY-MM-DD') >= ${query.from}`,
  );
}

function scoped(table: Table, query: StatsQuery): SQL | undefined {
  const { scope } = query;
  const owner =
    "affiliateId" in scope
      ? eq(table.affiliateId, scope.affiliateId)
      : and(
          eq(table.workspaceId, scope.workspaceId),
          scope.programId ? eq(table.programId, scope.programId) : undefined,
        );
  return and(
    owner,
    inWindow(table.createdAt, query),
    table === referrals ? eq(referrals.livemode, query.livemode) : undefined,
  );
}

async function countByDay(
  db: Database,
  table: Table,
  query: StatsQuery,
): Promise<DayCount[]> {
  return await db
    .select({ day: localDayOf(table, query.timeZone), count: count() })
    .from(table)
    .where(scoped(table, query))
    // By position: the time zone is a bound parameter, so repeating the
    // expression wouldn't count as the same one.
    .groupBy(sql`1`);
}

/** Clicks and referred customers per day. */
export async function dailyCounts(db: Database, query: StatsQuery) {
  const [clickDays, referralDays] = await Promise.all([
    countByDay(db, clicks, query),
    countByDay(db, referrals, query),
  ]);
  return { clicks: clickDays, referredCustomers: referralDays };
}

async function countByAffiliate(
  db: Database,
  table: Table,
  query: StatsQuery,
): Promise<Map<string, number>> {
  const rows = await db
    .select({ affiliateId: table.affiliateId, count: count() })
    .from(table)
    .where(scoped(table, query))
    .groupBy(table.affiliateId);
  return new Map(rows.map((row) => [row.affiliateId, row.count]));
}

export type AffiliateStats = {
  affiliateId: string;
  name: string;
  clicks: number;
  referredCustomers: number;
  conversionRate: number | null;
};

/** The affiliates who sent the most customers (then clicks) in the window. */
export async function topAffiliates(
  db: Database,
  query: StatsQuery,
  limit = 10,
): Promise<AffiliateStats[]> {
  const [clickCounts, referralCounts] = await Promise.all([
    countByAffiliate(db, clicks, query),
    countByAffiliate(db, referrals, query),
  ]);
  // Rank first, so names are fetched for the top few only.
  const top = [...new Set([...clickCounts.keys(), ...referralCounts.keys()])]
    .map((id) => ({
      id,
      clicks: clickCounts.get(id) ?? 0,
      referred: referralCounts.get(id) ?? 0,
    }))
    .sort((a, b) => b.referred - a.referred || b.clicks - a.clicks)
    .slice(0, limit);
  if (top.length === 0) return [];
  const names = new Map(
    (
      await db
        .select({ id: affiliates.id, name: user.name })
        .from(affiliates)
        .innerJoin(user, eq(user.id, affiliates.userId))
        .where(
          inArray(
            affiliates.id,
            top.map((a) => a.id),
          ),
        )
    ).map((row) => [row.id, row.name]),
  );
  return top.map((a) => ({
    affiliateId: a.id,
    name: names.get(a.id) ?? "",
    clicks: a.clicks,
    referredCustomers: a.referred,
    conversionRate: conversionRate(a.clicks, a.referred),
  }));
}
