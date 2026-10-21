import { type SQL, sql } from "drizzle-orm";
import { commissions } from "./schema/commissions.ts";

/**
 * commissionStatus (in @dop/core) as SQL, for totals and filters the
 * database has to compute. Kept in step by a test that compares the two.
 */
export function statusSql(net: SQL, now: Date): SQL<string> {
  return sql<string>`case
    when ${commissions.review} <> 'clear' then ${commissions.review}
    when ${net} <= 0 then 'reversed'
    when ${commissions.dueAt} > ${now.toISOString()}::timestamptz then 'pending'
    else 'due'
  end`;
}
