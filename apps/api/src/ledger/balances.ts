import { commissions, type Executor, ledgerEntries } from "@dop/db";
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { statusSql } from "../commissions/status-sql.ts";

/** One affiliate's money in one currency, in minor units. */
export type Balance = {
  affiliateId: string;
  currency: string;
  /** Commissions still within the hold period. */
  pending: bigint;
  /** Commissions waiting for the company's review. */
  held: bigint;
  /**
   * What's owed now: every other entry, including payouts already made and
   * refunds after them, so a refund after a payout comes off the next one.
   */
  due: bigint;
  /** Paid out so far. */
  paid: bigint;
};

/**
 * Balances from the ledger alone. A commission's entries count towards its
 * status (pending, held, or settled into due); entries about no commission
 * (payouts, opening balances) are always settled.
 */
export async function ledgerBalances(
  db: Executor,
  input: {
    livemode: boolean;
    workspaceId?: string | undefined;
    affiliateIds?: string[] | undefined;
    now: Date;
  },
): Promise<Balance[]> {
  if (input.affiliateIds?.length === 0) return [];
  const scope = and(
    eq(ledgerEntries.livemode, input.livemode),
    input.workspaceId
      ? eq(ledgerEntries.workspaceId, input.workspaceId)
      : undefined,
    input.affiliateIds
      ? inArray(ledgerEntries.affiliateId, input.affiliateIds)
      : undefined,
  );
  const nets = db
    .select({
      commissionId: ledgerEntries.commissionId,
      net: sql<string>`sum(${ledgerEntries.amount})`.as("net"),
    })
    .from(ledgerEntries)
    .where(scope)
    .groupBy(ledgerEntries.commissionId)
    .as("nets");
  const statuses = db
    .select({
      id: commissions.id,
      status: statusSql(sql`${nets.net}`, input.now).as("status"),
    })
    .from(commissions)
    .innerJoin(nets, eq(nets.commissionId, commissions.id))
    .as("statuses");
  const sumWhere = (condition: SQL) =>
    sql<string>`coalesce(sum(${ledgerEntries.amount}) filter (where ${condition}), 0)`;
  const rows = await db
    .select({
      affiliateId: ledgerEntries.affiliateId,
      currency: ledgerEntries.currency,
      pending: sumWhere(sql`${statuses.status} = 'pending'`),
      held: sumWhere(sql`${statuses.status} = 'held'`),
      due: sumWhere(
        sql`${statuses.status} is null or ${statuses.status} not in ('pending', 'held')`,
      ),
      paid: sumWhere(sql`${ledgerEntries.kind} = 'payout'`),
    })
    .from(ledgerEntries)
    .leftJoin(statuses, eq(statuses.id, ledgerEntries.commissionId))
    .where(scope)
    .groupBy(ledgerEntries.affiliateId, ledgerEntries.currency)
    .orderBy(ledgerEntries.affiliateId, ledgerEntries.currency);
  return rows.map((row) => ({
    affiliateId: row.affiliateId,
    currency: row.currency,
    pending: BigInt(row.pending),
    held: BigInt(row.held),
    due: BigInt(row.due),
    paid: -BigInt(row.paid),
  }));
}

/** Balances added up per currency, as the API shows totals. */
export function totalsByCurrency(balances: Balance[]) {
  const totals = new Map<string, Omit<Balance, "affiliateId">>();
  for (const balance of balances) {
    const total = totals.get(balance.currency) ?? {
      currency: balance.currency,
      pending: 0n,
      held: 0n,
      due: 0n,
      paid: 0n,
    };
    total.pending += balance.pending;
    total.held += balance.held;
    total.due += balance.due;
    total.paid += balance.paid;
    totals.set(balance.currency, total);
  }
  return [...totals.values()]
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map((total) => ({
      currency: total.currency,
      pending: total.pending.toString(),
      due: total.due.toString(),
      held: total.held.toString(),
      paid: total.paid.toString(),
    }));
}
