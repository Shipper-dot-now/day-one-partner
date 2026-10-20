import { z } from "@hono/zod-openapi";
import { parse } from "csv-parse/sync";
import {
  ImportBalance,
  ImportCustomer,
  ImportPromoter,
  MigrationSource,
} from "./json.ts";
import { MigrationConflict } from "./records.ts";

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
export type ExportRow = Record<string, unknown>;
const Row = z.record(z.string(), z.unknown());

export function parseExport(
  input: z.infer<typeof NormalizeInput>,
): ExportRow[] {
  try {
    if (input.format === "json")
      return z.array(Row).max(500).parse(JSON.parse(input.content));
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
    if (values.length > 500) throw new Error("Too many rows");
    return values.map((row) =>
      Object.fromEntries(headers.map((header, index) => [header, row[index]])),
    );
  } catch {
    throw new MigrationConflict(
      "Use a valid CSV with unique headers or a JSON array, with at most 500 records.",
    );
  }
}
function value(row: ExportRow, paths: string[]): unknown {
  for (const path of paths) {
    let current: unknown = row;
    for (const key of path.split("."))
      current = Row.safeParse(current).data?.[key];
    if (current !== undefined && current !== null && current !== "")
      return current;
  }
  return undefined;
}
function text(input: unknown): string | undefined {
  if (typeof input === "string") return input.trim();
  if (typeof input === "number" && Number.isSafeInteger(input))
    return input.toString();
  return undefined;
}
function list(input: unknown): string[] {
  if (Array.isArray(input)) return z.array(z.string()).parse(input);
  return (
    text(input)
      ?.split("|")
      .map((part) => part.trim())
      .filter(Boolean) ?? []
  );
}
const statuses: Record<string, string> = {
  active: "approved",
  accepted: "approved",
  approved: "approved",
  pending: "pending",
  rejected: "rejected",
  disabled: "suspended",
  suspicious: "suspended",
  suspended: "suspended",
};
export function normalizeExport(input: z.infer<typeof NormalizeInput>) {
  const output: z.infer<typeof NormalizedExport> = {
    promoters: [],
    customers: [],
    balances: [],
  };
  const rows = parseExport(input);
  for (const [index, row] of rows.entries()) {
    try {
      const get = (field: string, aliases: string[]) =>
        value(
          row,
          input.mapping[field] ? [input.mapping[field]] : [field, ...aliases],
        );
      if (input.kind === "promoters")
        output.promoters.push(normalizePromoter(row, get));
      if (input.kind === "customers")
        output.customers.push(normalizeCustomer(get));
      if (input.kind === "balances")
        output.balances.push(
          ImportBalance.parse({
            id: text(get("id", ["balance_id"])),
            promoterId: text(
              get("promoterId", ["promoter_id", "affiliate_id", "partner_id"]),
            ),
            amount: text(
              value(
                row,
                input.mapping.amount
                  ? [input.mapping.amount]
                  : ["amount_minor"],
              ),
            ),
            currency: text(get("currency", [])),
          }),
        );
    } catch {
      throw new MigrationConflict(
        `Row ${index + 1}: missing or invalid ${input.kind} fields. Map columns explicitly; balances must be integer minor units and customer commission history must be supplied.`,
      );
    }
  }
  return output;
}
type Getter = (field: string, aliases: string[]) => unknown;
function normalizePromoter(row: ExportRow, get: Getter) {
  const links = z
    .array(
      z.object({ token: z.string().optional(), url: z.string().optional() }),
    )
    .safeParse(row.links);
  const codes = get("codes", ["referral_code", "ref_id", "token"]);
  const urls = get("links", ["referral_link", "referral_url"]);
  return ImportPromoter.parse({
    id: text(get("id", ["promoter_id", "affiliate_id", "partner_id"])),
    email: text(get("email", [])),
    name:
      text(get("name", [])) ??
      [text(row.first_name), text(row.last_name)].filter(Boolean).join(" "),
    status: statuses[text(get("status", ["state"])) ?? ""],
    codes:
      codes === undefined && links.success
        ? links.data.flatMap((link) => (link.token ? [link.token] : []))
        : list(codes),
    links: links.success
      ? links.data.flatMap((link) => (link.url ? [link.url] : []))
      : list(urls),
  });
}
function normalizeCustomer(get: Getter) {
  const firstPaidAt = text(get("firstPaidAt", ["first_paid_at"]));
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
    referredAt: text(get("referredAt", ["referred_at", "created_at"])),
    firstPaidAt: firstPaidAt ?? null,
    commissionedPayments:
      count && /^[0-9]+$/.test(count) ? Number(count) : undefined,
  });
}
