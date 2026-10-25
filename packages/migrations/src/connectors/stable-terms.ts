import { createHash } from "node:crypto";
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

/**
 * A hash that ignores object key order. Staged records round-trip through
 * jsonb, which reorders keys, so approval must not depend on that order.
 */
export function canonicalFingerprint(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    // Default sort compares UTF-16 code units: stable across machines.
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    const members = keys.map(
      (key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`,
    );
    return `{${members.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
