import { commissions, type Database, ledgerEntries } from "@dop/db";
import { and, eq, ne, notExists, type SQL, sum } from "drizzle-orm";
import { inWindow, type StatsQuery } from "./queries.ts";

/** Money stats are for the company's view: a workspace, maybe one program. */
type ProgramQuery = StatsQuery & {
  scope: { workspaceId: string; programId?: string | undefined };
};

type CurrencyTotal = { currency: string; amount: string };

/**
 * The payments both tiles describe: commissioned payments made in the range,
 * in this Stripe mode, that the company didn't reject. Counting both tiles
 * over the same payments keeps them consistent whenever entries land.
 */
function paymentsInRange(query: ProgramQuery): SQL | undefined {
  const { workspaceId, programId } = query.scope;
  return and(
    eq(commissions.workspaceId, workspaceId),
    programId ? eq(commissions.programId, programId) : undefined,
    eq(commissions.livemode, query.livemode),
    ne(commissions.review, "rejected"),
    inWindow(commissions.paidAt, query),
  );
}

/** Postgres sums bigints exactly (as numeric strings); drop empty totals. */
function toTotals(
  rows: { currency: string; amount: string | null }[],
): CurrencyTotal[] {
  return rows
    .flatMap(({ currency, amount }) =>
      amount && amount !== "0" ? [{ currency, amount }] : [],
    )
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

/** What those customers paid, excluding tax and before refunds. */
async function salesTotals(db: Database, query: ProgramQuery) {
  const rows = await db
    .select({
      currency: commissions.saleCurrency,
      amount: sum(commissions.baseAmount),
    })
    .from(commissions)
    .where(
      and(
        paymentsInRange(query),
        // A replacement earns on the sale instead. A refund, even a full
        // one, still counts toward sales before refunds.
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
    .groupBy(commissions.saleCurrency);
  return toTotals(rows);
}

/**
 * What promoters earned on those payments, with every refund and dispute
 * since taken off: each commission's ledger, whenever its entries landed.
 * Refunds can't take back more than was earned, so it's never negative.
 */
async function commissionTotals(db: Database, query: ProgramQuery) {
  const rows = await db
    .select({
      currency: ledgerEntries.currency,
      amount: sum(ledgerEntries.amount),
    })
    .from(commissions)
    .innerJoin(
      ledgerEntries,
      and(
        eq(ledgerEntries.commissionId, commissions.id),
        eq(ledgerEntries.workspaceId, commissions.workspaceId),
      ),
    )
    .where(paymentsInRange(query))
    .groupBy(ledgerEntries.currency);
  return toTotals(rows);
}

/** Sales and what promoters earned on them, per currency. */
export async function moneyTotals(db: Database, query: ProgramQuery) {
  const [sales, earned] = await Promise.all([
    salesTotals(db, query),
    commissionTotals(db, query),
  ]);
  return { sales, commissions: earned };
}
