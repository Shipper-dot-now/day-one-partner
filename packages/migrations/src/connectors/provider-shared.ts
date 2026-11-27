import type { MigrationRawRow, SourceRecord } from "@dop/db";
import { z } from "zod";
import { fingerprint, MigrationConflict } from "../records.ts";
export const sourceId = z
  .union([z.string().min(1), z.number().int().safe()])
  .transform(String);
export const rawRows = z.array(z.record(z.string(), z.json()));
export const date = z.iso.datetime({ offset: true });
export const optionalDate = date.nullable().optional();
export function safeSourceRows(body: unknown): MigrationRawRow[] {
  return rawRows.parse(body);
}
export function sourceStatus(
  status: string,
): "approved" | "pending" | "rejected" | "suspended" {
  if (["active", "approved", "accepted"].includes(status)) return "approved";
  if (["pending", "invited"].includes(status)) return "pending";
  if (["rejected", "declined"].includes(status)) return "rejected";
  return "suspended";
}
export function sourceCode(value: string) {
  if (!/^[a-z0-9_-]{1,64}$/.test(value))
    throw new MigrationConflict(
      "A source referral code cannot be preserved. Resolve the code before replacing tracking.",
    );
  return value;
}
export function sourceRecords(
  resource: string,
  row: MigrationRawRow,
  read: (row: MigrationRawRow) => SourceRecord[],
): SourceRecord[] {
  try {
    return read(row);
  } catch (error) {
    if (!(error instanceof z.ZodError) && !(error instanceof MigrationConflict))
      throw error;
    return [
      {
        kind: "configuration",
        id: `invalid:${resource}:${fingerprint(row)}`,
        programId: "unresolved",
        original: row,
        issues: [
          `The source returned a ${resource} record with incomplete or unsupported fields. Its original data is preserved for review.`,
        ],
      },
    ];
  }
}

export function percentageBasisPoints(
  value: number | string | null | undefined,
): number | null {
  const rate = String(value);
  if (!/^\d+(\.\d{1,2})?$/.test(rate)) return null;
  const [whole = "0", fraction = ""] = rate.split(".");
  const points = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return points >= 1n && points <= 10000n ? Number(points) : null;
}
