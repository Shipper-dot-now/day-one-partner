import { type Executor, ledgerEntries } from "@dop/db";
import { and, eq, gt, inArray, sql } from "drizzle-orm";

export type NewEntry = typeof ledgerEntries.$inferInsert;

/**
 * Adds a ledger entry unless one with the same key already exists, so the
 * same Stripe event or job can never move money twice. Returns whether the
 * entry was added.
 */
export async function addEntry(
  db: Executor,
  entry: NewEntry,
): Promise<boolean> {
  const added = await db
    .insert(ledgerEntries)
    .values(entry)
    .onConflictDoNothing({
      target: [ledgerEntries.workspaceId, ledgerEntries.idempotencyKey],
    })
    .returning({ id: ledgerEntries.id });
  return added.length > 0;
}

export async function findEntry(
  db: Executor,
  workspaceId: string,
  idempotencyKey: string,
) {
  const [entry] = await db
    .select()
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.workspaceId, workspaceId),
        eq(ledgerEntries.idempotencyKey, idempotencyKey),
      ),
    );
  return entry ?? null;
}

const TAKEN_BACK = [
  "refund",
  "refund_reversed",
  "dispute",
  "dispute_reinstated",
] as const;

/**
 * A commission's running totals: what's left of it (net), the manual and
 * automatic adjustments to it, and for refunds and disputes, how much of the
 * payment was taken back and how much commission that reversed.
 */
export async function commissionTotals(db: Executor, commissionId: string) {
  const [totals] = await db
    .select({
      net: sql<string>`coalesce(sum(${ledgerEntries.amount}), 0)`,
      takenBack: sql<string>`coalesce(sum(${ledgerEntries.stripeAmount}) filter (where ${inArray(ledgerEntries.kind, [...TAKEN_BACK])}), 0)`,
      reversed: sql<string>`coalesce(-sum(${ledgerEntries.amount}) filter (where ${inArray(ledgerEntries.kind, [...TAKEN_BACK])}), 0)`,
      adjustments: sql<string>`coalesce(sum(${ledgerEntries.amount}) filter (where ${eq(ledgerEntries.kind, "adjustment")}), 0)`,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.commissionId, commissionId));
  return {
    net: BigInt(totals?.net ?? "0"),
    takenBack: BigInt(totals?.takenBack ?? "0"),
    reversed: BigInt(totals?.reversed ?? "0"),
    adjustments: BigInt(totals?.adjustments ?? "0"),
  };
}

export async function adjustedSince(
  db: Executor,
  commissionId: string,
  entryId: string,
) {
  const [later] = await db
    .select({ id: ledgerEntries.id })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.commissionId, commissionId),
        eq(ledgerEntries.kind, "adjustment"),
        gt(ledgerEntries.id, entryId),
      ),
    )
    .limit(1);
  return Boolean(later);
}
