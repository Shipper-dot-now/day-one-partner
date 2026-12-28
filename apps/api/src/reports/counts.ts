import {
  clicks,
  commissions,
  type Database,
  ledgerEntries,
  referrals,
} from "@dop/db";
import {
  and,
  count,
  countDistinct,
  eq,
  ne,
  notExists,
  sql,
  sum,
} from "drizzle-orm";
import {
  type Grouping,
  groupKeys,
  inRange,
  inScope,
  type ReportQuery,
} from "./dimensions.ts";

type Key = string | null;
type Input = { query: ReportQuery; by: Grouping };

/** A row's money, per currency: exact minor units as numeric strings. */
export type CurrencyAmounts = Map<string, string>;

/** Clicks per key; null when the grouping can't split clicks. */
export async function clickCounts(
  db: Database,
  { query, by }: Input,
): Promise<Map<Key, number> | null> {
  const key = groupKeys(by).click;
  if (!key) return null;
  const rows = await db
    .select({ key: sql<Key>`${key}`, n: count() })
    .from(clicks)
    .where(and(inScope(clicks, query), inRange(clicks.createdAt, query)))
    .groupBy(sql`1`);
  return new Map(rows.map((row) => [row.key, row.n]));
}

/** Customers credited in the range, per key. */
export async function referralCounts(
  db: Database,
  { query, by }: Input,
): Promise<Map<Key, number>> {
  const rows = await db
    .select({ key: sql<Key>`${groupKeys(by).referral}`, n: count() })
    .from(referrals)
    .leftJoin(clicks, eq(clicks.id, referrals.clickId))
    .where(
      and(
        inScope(referrals, query),
        eq(referrals.livemode, query.livemode),
        inRange(referrals.createdAt, query),
      ),
    )
    .groupBy(sql`1`);
  return new Map(rows.map((row) => [row.key, row.n]));
}

/**
 * Commissioned payments made in the range, in this Stripe mode, that the
 * company didn't reject: the same payments the stats page's money tiles use.
 */
function payments(query: ReportQuery) {
  return and(
    inScope(commissions, query),
    eq(commissions.livemode, query.livemode),
    ne(commissions.review, "rejected"),
    inRange(commissions.paidAt, query),
  );
}

/** Customers who made at least one such payment, per key. */
export async function payingCounts(
  db: Database,
  { query, by }: Input,
): Promise<Map<Key, number>> {
  const rows = await db
    .select({
      key: sql<Key>`${groupKeys(by).payment}`,
      n: countDistinct(commissions.referralId),
    })
    .from(commissions)
    .innerJoin(referrals, eq(referrals.id, commissions.referralId))
    .leftJoin(clicks, eq(clicks.id, referrals.clickId))
    .where(payments(query))
    .groupBy(sql`1`);
  return new Map(rows.map((row) => [row.key, row.n]));
}

function byKeyAndCurrency(
  rows: { key: Key; currency: string; amount: string | null }[],
): Map<Key, CurrencyAmounts> {
  const out = new Map<Key, CurrencyAmounts>();
  for (const { key, currency, amount } of rows) {
    if (!amount || amount === "0") continue;
    const amounts = out.get(key) ?? new Map<string, string>();
    amounts.set(currency, amount);
    out.set(key, amounts);
  }
  return out;
}

/**
 * What those customers paid, excluding tax and before refunds. A payment
 * whose commission was replaced counts once, through the replacement.
 */
export async function salesAmounts(
  db: Database,
  { query, by }: Input,
): Promise<Map<Key, CurrencyAmounts>> {
  const rows = await db
    .select({
      key: sql<Key>`${groupKeys(by).payment}`,
      currency: commissions.saleCurrency,
      amount: sum(commissions.baseAmount),
    })
    .from(commissions)
    .innerJoin(referrals, eq(referrals.id, commissions.referralId))
    .leftJoin(clicks, eq(clicks.id, referrals.clickId))
    .where(
      and(
        payments(query),
        notExists(
          db
            .select({ id: ledgerEntries.id })
            .from(ledgerEntries)
            .where(
              and(
                eq(ledgerEntries.commissionId, commissions.id),
                eq(ledgerEntries.kind, "superseded"),
              ),
            ),
        ),
      ),
    )
    .groupBy(sql`1`, commissions.saleCurrency);
  return byKeyAndCurrency(rows);
}

/** What promoters earned on those payments, every refund since taken off. */
export async function earnedAmounts(
  db: Database,
  { query, by }: Input,
): Promise<Map<Key, CurrencyAmounts>> {
  const rows = await db
    .select({
      key: sql<Key>`${groupKeys(by).payment}`,
      currency: ledgerEntries.currency,
      amount: sum(ledgerEntries.amount),
    })
    .from(commissions)
    .innerJoin(referrals, eq(referrals.id, commissions.referralId))
    .leftJoin(clicks, eq(clicks.id, referrals.clickId))
    .innerJoin(
      ledgerEntries,
      and(
        eq(ledgerEntries.commissionId, commissions.id),
        eq(ledgerEntries.workspaceId, commissions.workspaceId),
      ),
    )
    .where(payments(query))
    .groupBy(sql`1`, ledgerEntries.currency);
  return byKeyAndCurrency(rows);
}
