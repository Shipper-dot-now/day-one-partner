import { type BillingMonth, monthBounds } from "@dop/core";
import { and, eq, gte, lt, ne, sql } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { commissions, ledgerEntries } from "./schema/commissions.ts";

/** Revenue in minor units, by currency. */
export type RevenueByCurrency = Map<string, bigint>;

/**
 * What referred customers paid in the month, before tax: each commission's
 * sale, reduced in the same proportion refunds and disputes reduced the
 * commission, and nothing for rejected ones or ones an earlier payment took
 * the place of (`superseded`). A company's hand adjustments
 * change the commission, not the sale, so the proportion is measured
 * against the adjusted commission (and one adjusted to nothing counts
 * nothing, like a rejected one). Rounded down, so usage is never
 * overstated. One query over what's recorded, so the dashboard shows it
 * live and the worker bills on the same figure.
 */
export async function affiliateRevenue(
  db: Executor,
  input: {
    workspaceId: string;
    livemode: boolean;
    month: BillingMonth;
    /** Only sales from this moment on. */
    since?: Date;
  },
): Promise<RevenueByCurrency> {
  const { start, end } = monthBounds(input.month);
  const nets = db
    .select({
      commissionId: ledgerEntries.commissionId,
      net: sql<string>`sum(${ledgerEntries.amount})`.as("net"),
      adjusted:
        sql<string>`coalesce(sum(${ledgerEntries.amount}) filter (where ${ledgerEntries.kind} = 'adjustment'), 0)`.as(
          "adjusted",
        ),
    })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.workspaceId, input.workspaceId),
        eq(ledgerEntries.livemode, input.livemode),
      ),
    )
    .groupBy(ledgerEntries.commissionId)
    .as("nets");
  const rows = await db
    .select({
      currency: commissions.saleCurrency,
      // sum() of bigints is numeric, so cast the net back: bigint division
      // truncates, which for a non-negative net rounds down.
      revenue: sql<string>`coalesce(sum(${commissions.baseAmount} * least(greatest(${nets.net}, 0), greatest(${commissions.amount} + ${nets.adjusted}, 0))::bigint / nullif(${commissions.amount} + ${nets.adjusted}::bigint, 0)), 0)`,
    })
    .from(commissions)
    .innerJoin(nets, eq(nets.commissionId, commissions.id))
    .where(
      and(
        eq(commissions.workspaceId, input.workspaceId),
        eq(commissions.livemode, input.livemode),
        ne(commissions.review, "rejected"),
        gte(commissions.paidAt, start),
        lt(commissions.paidAt, end),
        input.since ? gte(commissions.paidAt, input.since) : undefined,
      ),
    )
    .groupBy(commissions.saleCurrency);
  return new Map(rows.map((row) => [row.currency, BigInt(row.revenue)]));
}
