import { type Database, ledgerEntries, migrationRecords } from "@dop/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { CommissionTotalsJson } from "./json.ts";

export async function addImportedBalances(
  db: Database,
  input: {
    workspaceId?: string;
    affiliateId?: string;
    livemode: boolean;
  },
  totals: z.infer<typeof CommissionTotalsJson>[],
) {
  const openings = await db
    .select({
      currency: ledgerEntries.currency,
      amount: sql<string>`sum(${ledgerEntries.amount})`,
    })
    .from(ledgerEntries)
    .innerJoin(
      migrationRecords,
      and(
        sql`${migrationRecords.targetId} = ${ledgerEntries.id}::text`,
        eq(migrationRecords.workspaceId, ledgerEntries.workspaceId),
      ),
    )
    .where(
      and(
        inArray(migrationRecords.kind, ["balance", "balance_reversal"]),
        eq(migrationRecords.livemode, input.livemode),
        input.workspaceId
          ? eq(ledgerEntries.workspaceId, input.workspaceId)
          : undefined,
        input.affiliateId
          ? eq(ledgerEntries.affiliateId, input.affiliateId)
          : undefined,
      ),
    )
    .groupBy(ledgerEntries.currency);
  const result = new Map(totals.map((row) => [row.currency, row]));
  for (const row of openings) {
    const current = result.get(row.currency) ?? {
      currency: row.currency,
      pending: "0",
      due: "0",
      held: "0",
    };
    result.set(row.currency, {
      ...current,
      due: (BigInt(current.due) + BigInt(row.amount)).toString(),
    });
  }
  return [...result.values()].sort((a, b) =>
    a.currency.localeCompare(b.currency),
  );
}
