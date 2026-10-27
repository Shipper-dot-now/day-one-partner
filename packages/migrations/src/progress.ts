import type {
  MigrationProgressSummary,
  MigrationSourceCustomerData,
} from "@dop/db";
import type { NormalizedRow } from "./normalize.ts";

export function emptySummary(fingerprint: string): MigrationProgressSummary {
  return {
    fingerprint,
    promoters: 0,
    customers: 0,
    balances: 0,
    skipped: 0,
    totals: [],
  };
}
export function countRow(
  summary: MigrationProgressSummary,
  row: NormalizedRow | { kind: "customers"; data: MigrationSourceCustomerData },
  skipped: boolean,
) {
  if (skipped) {
    summary.skipped++;
    return;
  }
  summary[row.kind]++;
  if (row.kind !== "balances") return;
  const current = summary.totals.find(
    (item) => item.currency === row.data.currency,
  );
  if (current)
    current.amount = (
      BigInt(current.amount) + BigInt(row.data.amount)
    ).toString();
  else
    summary.totals.push({
      currency: row.data.currency,
      amount: row.data.amount,
    });
}
