import { z } from "@hono/zod-openapi";
import { parse } from "csv-parse/sync";
import {
  ImportBalance,
  ImportCustomer,
  ImportPromoter,
  MigrationSource,
} from "./json.ts";
import {
  assertExportSource,
  rowValidationMessage,
} from "./normalization-errors.ts";
import { MigrationConflict } from "./records.ts";
import { type Getter, normalizePromoter, text } from "./source-promoters.ts";

export const NormalizeInput = z
  .object({
    source: MigrationSource,
    kind: z.enum(["promoters", "customers", "balances"]),
    format: z.enum(["csv", "json"]),
    content: z.string().min(1).max(1_000_000),
    mapping: z.record(z.string().max(100), z.string().max(100)).default({}),
  })
  .openapi("MigrationNormalizeInput");
export const NormalizedExport = z
  .object({
    promoters: z.array(ImportPromoter),
    customers: z.array(ImportCustomer),
    balances: z.array(ImportBalance),
  })
  .openapi("MigrationNormalizedExport");
export const ExportColumns = z
  .object({
    headers: z.array(z.string()),
    records: z.number().int(),
  })
  .openapi("MigrationExportColumns");
export type ExportRow = Record<string, unknown>;
const Row = z.record(z.string(), z.unknown());

export function parseExport(
  input: z.infer<typeof NormalizeInput>,
): ExportRow[] {
  try {
    if (input.format === "json")
      return z.array(Row).parse(JSON.parse(input.content));
    const rows = parse(input.content, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      max_record_size: 50_000,
    });
    const [headers, ...values] = rows;
    if (
      !headers ||
      headers.length > 100 ||
      new Set(headers).size !== headers.length ||
      headers.some((header) => !header)
    )
      throw new Error("Invalid headers");
    return values.map((row) =>
      Object.fromEntries(headers.map((header, index) => [header, row[index]])),
    );
  } catch (error) {
    if (error instanceof MigrationConflict) throw error;
    throw new MigrationConflict(
      "Use a valid CSV with unique headers or a JSON array.",
    );
  }
}
export function value(row: ExportRow, paths: string[]): unknown {
  for (const path of paths) {
    if (Object.hasOwn(row, path) && row[path] !== "" && row[path] != null)
      return row[path];
    let current: unknown = row;
    for (const key of path.split("."))
      current = Row.safeParse(current).data?.[key];
    if (current !== undefined && current !== null && current !== "")
      return current;
  }
  return undefined;
}
export type NormalizedRow =
  | { kind: "promoters"; data: z.infer<typeof ImportPromoter> }
  | { kind: "customers"; data: z.infer<typeof ImportCustomer> }
  | { kind: "balances"; data: z.infer<typeof ImportBalance> };
export function normalizeExport(input: z.infer<typeof NormalizeInput>) {
  const output: z.infer<typeof NormalizedExport> = {
    promoters: [],
    customers: [],
    balances: [],
  };
  for (const [index, row] of parseExport(input).entries()) {
    const result = normalizeExportRow({ ...input, index, row });
    if (result.kind === "promoters") output.promoters.push(result.data);
    if (result.kind === "customers") output.customers.push(result.data);
    if (result.kind === "balances") output.balances.push(result.data);
  }
  return output;
}
export function normalizeExportRow(
  input: Pick<z.infer<typeof NormalizeInput>, "source" | "kind" | "mapping"> & {
    row: ExportRow;
    index: number;
  },
): NormalizedRow {
  const { row } = input;
  try {
    assertExportSource(input);
    const get = (field: string, aliases: string[]) =>
      value(
        row,
        input.mapping[field] ? [input.mapping[field]] : [field, ...aliases],
      );
    if (input.kind === "promoters")
      return {
        kind: "promoters",
        data: normalizePromoter(row, get, input.source),
      };
    if (input.kind === "customers")
      return { kind: "customers", data: normalizeCustomer(get) };
    return {
      kind: "balances",
      data: ImportBalance.parse({
        // The general getter treats null and blank as absent. Neither is
        // evidence that money is safe to pay.
        held: input.mapping.held ? (get("held", []) ?? null) : row.held,
        id: text(get("id", ["balance_id"])),
        promoterId: text(
          get("promoterId", ["promoter_id", "affiliate_id", "partner_id"]),
        ),
        amount: text(
          value(
            row,
            input.mapping.amount ? [input.mapping.amount] : ["amount_minor"],
          ),
        ),
        currency: text(get("currency", [])),
      }),
    };
  } catch (error) {
    throw new MigrationConflict(
      rowValidationMessage({ kind: input.kind, index: input.index, error }),
    );
  }
}
function normalizeCustomer(get: Getter) {
  const firstPaidAt = exportDate(get("firstPaidAt", ["first_paid_at"]));
  const count = text(get("commissionedPayments", ["commissioned_payments"]));
  return ImportCustomer.parse({
    id: text(get("id", ["referral_id", "customer_id"])),
    promoterId: text(
      get("promoterId", [
        "promoter_id",
        "affiliate_id",
        "affiliate.id",
        "partner_id",
      ]),
    ),
    stripeCustomerId: text(get("stripeCustomerId", ["stripe_customer_id"])),
    referredAt: exportDate(get("referredAt", ["referred_at", "created_at"])),
    firstPaidAt: firstPaidAt ?? null,
    commissionedPayments:
      count && /^[0-9]+$/.test(count) ? Number(count) : undefined,
  });
}
function exportDate(input: unknown) {
  return text(input)?.replace(
    /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/,
    "$1T$2Z",
  );
}
