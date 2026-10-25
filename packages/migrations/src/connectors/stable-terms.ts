import type { MigrationRawRow, SourceRecord } from "@dop/db";

/** Live counters (sales, revenue, referrals) change constantly and say nothing about terms. */
export function withoutStats(original: MigrationRawRow | undefined) {
  if (!original) return original;
  const { stats: _stats, ...terms } = original;
  return terms;
}

/** A source record minus its program's live counters, for change detection. */
export function stableRecord(data: SourceRecord) {
  if (data.kind !== "program") return data;
  return { ...data, original: withoutStats(data.original) };
}
