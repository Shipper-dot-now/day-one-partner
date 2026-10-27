import type { MigrationRawRow } from "@dop/db";
import { z } from "@hono/zod-openapi";
import { value } from "./normalize.ts";
import { MigrationConflict } from "./records.ts";
import { text } from "./source-promoters.ts";

const optionalText = z.string().max(500).nullable();
const date = z.iso.datetime({ offset: true }).nullable();
export const SourceCustomer = z.object({
  recordType: z.literal("source_customer"),
  id: z.string().min(1).max(200),
  email: z.email().nullable(),
  uid: optionalText,
  name: optionalText,
  promoterId: optionalText,
  promoterEmail: z.email().nullable(),
  refToken: optionalText,
  campaign: optionalText,
  state: optionalText,
  referredAt: date,
  customerSince: date,
  cancelledAt: date,
  expiresAt: date,
  stripeCustomerId: z
    .string()
    .regex(/^cus_[A-Za-z0-9]+$/)
    .nullable(),
  stripeAccountId: optionalText,
  requiresReview: z.boolean(),
  original: z.record(z.string(), z.json()),
});
export function normalizeSourceCustomer(input: {
  source: string;
  mapping: Record<string, string>;
  row: MigrationRawRow;
  index: number;
}) {
  const get = (field: string, aliases: string[] = []) => {
    const paths = input.mapping[field]
      ? [input.mapping[field]]
      : [field, ...aliases];
    for (const path of paths) {
      const result = text(value(input.row, [path]));
      if (result) return result;
    }
    return null;
  };
  const parsedDate = (field: string, aliases: string[]) => {
    const raw = get(field, aliases)?.replace(
      /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/,
      "$1T$2Z",
    );
    return z.iso.datetime({ offset: true }).safeParse(raw).data ?? null;
  };
  const email =
    z.email().safeParse(get("email", ["customer.email"])?.toLowerCase()).data ??
    null;
  const promoterEmail =
    z
      .email()
      .safeParse(
        get("promoterEmail", [
          "promoter_email",
          "affiliate.email",
          "promoter_campaign.promoter.email",
        ])?.toLowerCase(),
      ).data ?? null;
  const uid = get("uid", ["customer_uid"]);
  // The affiliate's Stripe identity is never the referred customer's identity.
  const stripeId = get("stripeCustomerId", [
    "stripe_customer_id",
    "customer.id",
  ]);
  const stripeCustomerId =
    z
      .string()
      .regex(/^cus_[A-Za-z0-9]+$/)
      .safeParse(stripeId ?? uid).data ?? null;
  const result = SourceCustomer.safeParse({
    recordType: "source_customer",
    id: get("id", ["referral_id"]),
    email,
    uid,
    name:
      get("name", ["customer.name"]) ??
      ([get("first_name"), get("last_name")].filter(Boolean).join(" ") || null),
    promoterId: get("promoterId", [
      "promoter_id",
      "affiliate_id",
      "affiliate.id",
      "promoter_campaign.promoter_id",
    ]),
    promoterEmail,
    refToken: get("refToken", ["ref_token", "link.token"]),
    campaign: get("campaign", [
      "campaign_id",
      "campaign.id",
      "promoter_campaign.campaign_id",
    ]),
    state: get("state", ["conversion_state"]),
    referredAt: parsedDate("referredAt", ["created_at", "referred_at"]),
    customerSince: parsedDate("customerSince", [
      "customer_since",
      "became_conversion_at",
    ]),
    cancelledAt: parsedDate("cancelledAt", ["cancelled_at", "deactivated_at"]),
    expiresAt: parsedDate("expiresAt", ["expires_at"]),
    stripeCustomerId,
    stripeAccountId: get("stripeAccountId", ["stripe_account_id"]),
    requiresReview: Boolean(
      hasSplit(input.row.split_details) ||
        input.row.is_expired === true ||
        input.row.is_expired === "true",
    ),
    original: input.row,
  });
  if (!result.success)
    throw new MigrationConflict(
      `Row ${input.index + 1}: a source referral ID and valid customer fields are required. Check the column mapping.`,
    );
  return result.data;
}

function hasSplit(split: MigrationRawRow[string] | undefined) {
  if (Array.isArray(split)) return split.length > 0;
  if (split && typeof split === "object") return Object.keys(split).length > 0;
  return Boolean(split);
}
