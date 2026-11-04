import { affiliates, type Database, ledgerEntries, user } from "@dop/db";
import { z } from "@hono/zod-openapi";
import { and, asc, eq, sum } from "drizzle-orm";
import { MoneyJson } from "../lib/money-json.ts";

/** One affiliate's opening balance in one currency, as imported. */
export const OpeningBalanceJson = z
  .object({
    affiliate: z.object({ id: z.uuid(), name: z.string(), email: z.string() }),
    /** Owed: imported as payable, or released after review. */
    owed: MoneyJson,
    /**
     * Not due yet at the old platform (still in its hold period there):
     * becomes owed on its own date, like a commission earned here.
     */
    pending: MoneyJson,
    /** Still held for the company's review, outside what's payable. */
    held: MoneyJson,
  })
  .openapi("OpeningBalance");

/**
 * The balances imported from another platform, by affiliate: what each was
 * owed when they came across, apart from commissions earned here. A
 * correction or reversal is its own entry, so these are net of them.
 */
export async function openingBalances(
  db: Database,
  input: { workspaceId: string; livemode: boolean; now: Date },
): Promise<z.infer<typeof OpeningBalanceJson>[]> {
  const rows = await db
    .select({
      affiliateId: ledgerEntries.affiliateId,
      name: user.name,
      email: user.email,
      currency: ledgerEntries.currency,
      held: ledgerEntries.openingBalanceHeld,
      dueAt: ledgerEntries.openingBalanceDueAt,
      amount: sum(ledgerEntries.amount).mapWith(BigInt),
    })
    .from(ledgerEntries)
    .innerJoin(affiliates, eq(affiliates.id, ledgerEntries.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(
      and(
        eq(ledgerEntries.workspaceId, input.workspaceId),
        eq(ledgerEntries.livemode, input.livemode),
        eq(ledgerEntries.kind, "opening_balance"),
      ),
    )
    .groupBy(
      ledgerEntries.affiliateId,
      user.name,
      user.email,
      ledgerEntries.currency,
      ledgerEntries.openingBalanceHeld,
      ledgerEntries.openingBalanceDueAt,
    )
    .orderBy(asc(user.name));
  const byAffiliate = new Map<string, z.infer<typeof OpeningBalanceJson>>();
  for (const row of rows) {
    const key = `${row.affiliateId}:${row.currency}`;
    const zero = { amount: "0", currency: row.currency };
    const entry = byAffiliate.get(key) ?? {
      affiliate: { id: row.affiliateId, name: row.name, email: row.email },
      owed: zero,
      pending: zero,
      held: zero,
    };
    const part = partOf(row, input.now);
    const total = BigInt(entry[part].amount) + row.amount;
    byAffiliate.set(key, {
      ...entry,
      [part]: { amount: total.toString(), currency: row.currency },
    });
  }
  return [...byAffiliate.values()].filter((entry) =>
    [entry.owed, entry.pending, entry.held].some((m) => m.amount !== "0"),
  );
}

/** Held for review, not due yet at the old platform, or owed now. */
function partOf(row: { held: boolean; dueAt: Date | null }, now: Date) {
  if (row.held) return "held" as const;
  return row.dueAt !== null && row.dueAt > now
    ? ("pending" as const)
    : ("owed" as const);
}
