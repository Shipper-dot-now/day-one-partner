import {
  type Executor,
  type LedgerEntry,
  ledgerEntries,
  type MigrationConnector,
  migrationRecords as records,
} from "@dop/db";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { balancePrefix, type Referrer, referrerKey } from "./balance-plan.ts";
import { membershipId } from "./context.ts";

/** The ledger key an update's reversal of an earlier balance entry uses. */
export const UPDATE_REVERSAL = "migration-update-reversal:";

/** An imported opening balance still in effect: not reversed. */
export type CurrentBalance = { recordId: string; entry: LedgerEntry };

/** What's recorded for one referrer of the import. */
export type CurrentReferrer = {
  affiliateId: string | null;
  balances: CurrentBalance[];
  /** The company already released or reversed one of these balances. */
  touched: "released" | "reversed" | null;
};

const imported = (item: MigrationConnector) =>
  and(
    eq(records.workspaceId, item.workspaceId),
    eq(records.source, item.source),
    eq(records.sourceAccount, item.sourceAccount ?? ""),
    eq(records.livemode, item.livemode),
  );

/** A balance ID's referrer prefix: everything before `:CUR:` and its part. */
const PREFIX = /^(.*?):[A-Z]{3}:(?:payable|held|due:)/;

/**
 * Each referrer's affiliate, opening balances in effect, and whether the
 * company has already released or reversed any of them by hand.
 */
export async function currentBalances(
  tx: Executor,
  item: MigrationConnector,
  referrers: Referrer[],
): Promise<Map<string, CurrentReferrer>> {
  const byPrefix = new Map(referrers.map((r) => [balancePrefix(r), r]));
  const byMembership = new Map(
    referrers.map((r) => [membershipId(r.programKey, r.promoter), r]),
  );
  const current = new Map<string, CurrentReferrer>(
    referrers.map((r) => [
      referrerKey(r),
      { affiliateId: null, balances: [], touched: null },
    ]),
  );
  const promoters = await tx
    .select({ externalId: records.externalId, targetId: records.targetId })
    .from(records)
    .where(and(imported(item), eq(records.kind, "promoter")));
  for (const promoter of promoters) {
    const referrer = byMembership.get(promoter.externalId);
    const found = referrer && current.get(referrerKey(referrer));
    if (found) found.affiliateId = promoter.targetId;
  }
  const corrections = await correctionsOf(tx, item);
  const balances = await tx
    .select({
      recordId: records.id,
      externalId: records.externalId,
      entry: ledgerEntries,
    })
    .from(records)
    .innerJoin(
      ledgerEntries,
      and(
        sql`${ledgerEntries.id}::text = ${records.targetId}`,
        eq(ledgerEntries.workspaceId, records.workspaceId),
      ),
    )
    .where(
      and(
        imported(item),
        eq(records.kind, "balance"),
        like(records.externalId, "connector:%"),
      ),
    );
  for (const balance of balances) {
    const prefix = PREFIX.exec(balance.externalId)?.[1];
    const referrer = prefix ? byPrefix.get(prefix) : undefined;
    const found = referrer && current.get(referrerKey(referrer));
    if (!found) continue;
    const correction = corrections.get(balance.recordId);
    if (correction === "superseded") continue;
    if (correction) found.touched = correction;
    found.balances.push({ recordId: balance.recordId, entry: balance.entry });
  }
  return current;
}

/** Releases and reversals of the import's balances, by balance record. */
async function correctionsOf(tx: Executor, item: MigrationConnector) {
  const rows = await tx
    .select({
      kind: records.kind,
      of: records.externalId,
      key: ledgerEntries.idempotencyKey,
    })
    .from(records)
    .leftJoin(
      ledgerEntries,
      sql`${ledgerEntries.id}::text = ${records.targetId}`,
    )
    .where(
      and(
        imported(item),
        inArray(records.kind, ["balance_reversal", "balance_release"]),
      ),
    );
  const corrections = new Map<string, "released" | "reversed" | "superseded">();
  for (const row of rows) {
    if (row.kind === "balance_release") corrections.set(row.of, "released");
    else if (row.key?.startsWith(UPDATE_REVERSAL))
      corrections.set(row.of, corrections.get(row.of) ?? "superseded");
    else corrections.set(row.of, "reversed");
  }
  return corrections;
}

/** Affiliates paid out since the switch, by affiliate and currency. */
export async function paidOut(tx: Executor, item: MigrationConnector) {
  const rows = await tx
    .selectDistinct({
      affiliateId: ledgerEntries.affiliateId,
      currency: ledgerEntries.currency,
    })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.workspaceId, item.workspaceId),
        eq(ledgerEntries.livemode, item.livemode),
        eq(ledgerEntries.kind, "payout"),
      ),
    );
  return new Set(rows.map((r) => `${r.affiliateId}:${r.currency}`));
}
