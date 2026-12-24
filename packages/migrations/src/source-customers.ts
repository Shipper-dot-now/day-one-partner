import type { ImportedCustomer, MigrationRawRow } from "@dop/db";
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
function stripeIdAliases(source: string) {
  return source === "rewardful"
    ? ["stripe_customer_id", "customer.id"]
    : ["stripe_customer_id"];
}

/** Older readers copied application UIDs and unrelated customer IDs into the Stripe field. */
export function inferredStripeId(
  source: string,
  profile: ImportedCustomer["profile"],
) {
  const id = profile.stripeCustomerId;
  if (!id) return false;
  return !["stripeCustomerId", ...stripeIdAliases(source)].some(
    (path) => text(value(profile.original, [path])) === id,
  );
}

// Uploaded profiles may have used a custom column mapping. Hide only
// the two values the old readers inferred without an explicit mapping.
export function reviewProfile(row: ImportedCustomer) {
  const { profile, source } = row;
  const id = profile.stripeCustomerId;
  const fromHandle =
    id === profile.uid || id === text(value(profile.original, ["customer.id"]));
  return fromHandle && inferredStripeId(source, profile)
    ? { ...profile, stripeCustomerId: null }
    : profile;
}

export const SOURCE_ID_EVIDENCE =
  "Source API customer ID verified against Stripe connection ";

// Only an old automatic ID check is suspect. A later manual review or a
// unique label/email match can independently confirm the very same ID.
export function staleBillingProof(row: ImportedCustomer) {
  return (
    row.revision === 0 &&
    row.stripeCustomerId === row.profile.stripeCustomerId &&
    row.billingEvidence?.startsWith(SOURCE_ID_EVIDENCE) &&
    inferredStripeId(row.source, row.profile)
  );
}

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
  // An application UID can look exactly like another buyer's Stripe ID.
  const stripeId = get("stripeCustomerId", stripeIdAliases(input.source));
  const stripeCustomerId =
    z
      .string()
      .regex(/^cus_[A-Za-z0-9]+$/)
      .safeParse(stripeId).data ?? null;
  const expiresAt = parsedDate("expiresAt", ["expires_at"]);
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
    expiresAt,
    stripeCustomerId,
    stripeAccountId: get("stripeAccountId", ["stripe_account_id"]),
    requiresReview: Boolean(
      hasSplit(input.row.split_details) ||
        expiryNeedsReview(input.row) ||
        (!expiresAt && get("expiresAt", ["expires_at"])),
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

// A source can send a boolean or a CSV flag. Unrecognized evidence
// requires review even when the source provides no expiry timestamp.
export function expiryNeedsReview(row: MigrationRawRow) {
  const flag = row.is_expired;
  if (flag == null || flag === false) return false;
  return !["", "0", "false"].includes(text(flag)?.toLowerCase() ?? "unknown");
}
