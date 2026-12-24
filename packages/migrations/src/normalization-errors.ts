import type { MigrationKind, MigrationSource } from "@dop/db";
import { z } from "zod";
import { MigrationConflict } from "./records.ts";

const names = {
  tolt: "Tolt",
  rewardful: "Rewardful",
  firstpromoter: "FirstPromoter",
  dub: "Dub",
};
export function assertExportSource(input: {
  source: MigrationSource;
  kind: MigrationKind;
  row: Record<string, unknown>;
}) {
  if (input.kind !== "promoters") return;
  let detected: MigrationSource | undefined;
  if (
    Object.hasOwn(input.row, "default_campaign_state") &&
    Object.hasOwn(input.row, "default_referral_link")
  )
    detected = "firstpromoter";
  if (
    ["ID", "Email", "State", "Tokens"].every((key) =>
      Object.hasOwn(input.row, key),
    )
  )
    detected = "rewardful";
  if (detected && detected !== input.source)
    throw new MigrationConflict(
      `This looks like a ${names[detected]} promoter export, but ${names[input.source]} is selected. Choose ${names[detected]} as the source platform and upload the file again.`,
    );
}

const advice: Record<string, string> = {
  id: "source record ID",
  email: "valid email address",
  name: "name of 1 to 200 characters",
  status: "supported promoter status",
  codes:
    "1 to 20 referral codes, each using 1 to 64 letters, numbers, underscores or hyphens",
  links: "valid http or https referral URLs",
  promoterId: "source promoter ID",
  stripeCustomerId: "Stripe customer ID starting with cus_",
  referredAt: "referral date with timezone",
  firstPaidAt:
    "first payment date with timezone, or empty when no payments were commissioned",
  commissionedPayments:
    "number of previously commissioned payments, including 0",
  held: "JSON boolean true or false",
  amount: "positive integer minor units, for example 1250 for USD 12.50",
  currency: "three-letter uppercase currency code",
};
export function rowValidationMessage(input: {
  kind: MigrationKind;
  index: number;
  error: unknown;
}) {
  const prefix = `Row ${input.index + 1}`;
  if (input.error instanceof MigrationConflict)
    return `${prefix}: ${input.error.message}`;
  const fields =
    input.error instanceof z.ZodError
      ? [...new Set(input.error.issues.map((issue) => issue.path[0]))]
          .filter(
            (field): field is string =>
              typeof field === "string" && Object.hasOwn(advice, field),
          )
          .map((field) => `${field} (${advice[field]})`)
      : [];
  const details = fields.length ? `: ${fields.join("; ")}.` : ".";
  const history =
    input.kind === "customers"
      ? " Customer commission history must be supplied; first payment date and prior commission count must agree."
      : "";
  return `${prefix}: missing or invalid ${input.kind} fields${details} Check the source platform and column mapping.${history}`;
}
