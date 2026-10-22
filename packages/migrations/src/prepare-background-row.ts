import type { MigrationKind, MigrationRawRow, MigrationSource } from "@dop/db";
import { existingCustomerProfile } from "./customer-records.ts";
import { normalizeExportRow } from "./normalize.ts";
import { preflightRow } from "./preflight.ts";
import { normalizeSourceCustomer } from "./source-customers.ts";
import type { PreflightContext } from "./staged-target.ts";

export async function prepareBackgroundRow(
  ctx: PreflightContext,
  raw: {
    source: MigrationSource;
    kind: MigrationKind;
    row: MigrationRawRow;
    index: number;
    mapping: Record<string, string>;
  },
  profiles: boolean,
) {
  if (profiles && raw.kind === "customers") {
    const data = normalizeSourceCustomer(raw);
    const skipped = Boolean(
      (await existingCustomerProfile(ctx, data)).existing,
    );
    return { normalized: { kind: "customers" as const, data }, skipped };
  }
  const normalized = normalizeExportRow(raw);
  return { normalized, skipped: await preflightRow(ctx, normalized) };
}
