import { normalizeTrackingCode } from "@dop/core";
import { z } from "zod";
import { firstPromoterLinks } from "./firstpromoter-links.ts";

export { firstPromoterParameter } from "./firstpromoter-links.ts";

import { ImportPromoter, type MigrationInput } from "./json.ts";

type ExportRow = Record<string, unknown>;
export type Getter = (field: string, aliases: string[]) => unknown;
export function text(input: unknown): string | undefined {
  if (typeof input === "string") return input.trim();
  if (typeof input === "number" && Number.isSafeInteger(input))
    return input.toString();
  return undefined;
}
function list(input: unknown, separator = "|"): string[] {
  if (Array.isArray(input)) return z.array(z.string()).parse(input);
  return (
    text(input)
      ?.split(separator)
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
export function normalizePromoter(
  row: ExportRow,
  get: Getter,
  source: MigrationInput["source"],
) {
  const nested = z
    .array(
      z.object({ token: z.string().optional(), url: z.string().optional() }),
    )
    .safeParse(row.links);
  const native = source === "firstpromoter" ? firstPromoterLinks(row) : null;
  const codes = get("codes", ["referral_code", "ref_id", "token", "Tokens"]);
  const urls = get("links", ["referral_link", "referral_url", "Links"]);
  const separator =
    source === "rewardful" && row.Tokens !== undefined ? "," : "|";
  const nestedCodes = nested.success
    ? nested.data.flatMap((link) => (link.token ? [link.token] : []))
    : [];
  const nestedUrls = nested.success
    ? nested.data.flatMap((link) => (link.url ? [link.url] : []))
    : [];
  const email = text(get("email", ["Email"]));
  const name =
    text(get("name", [])) ??
    ([
      text(row.first_name ?? row["First Name"]),
      text(row.last_name ?? row["Last Name"]),
    ]
      .filter(Boolean)
      .join(" ") ||
      email);
  const rawCodes =
    codes === undefined
      ? (native?.codes ?? nestedCodes)
      : list(codes, separator);
  return ImportPromoter.parse({
    id: text(get("id", ["promoter_id", "affiliate_id", "partner_id", "ID"])),
    email,
    name,
    sourceCampaign: text(
      get("sourceCampaign", [
        "default_campaign",
        "campaign_id",
        "campaign.id",
        "Campaign ID",
      ]),
    ),
    status:
      statuses[
        text(get("status", ["state", "State", "default_campaign_state"])) ?? ""
      ],
    codes: rawCodes.map((code) =>
      code ? (normalizeTrackingCode(code) ?? code) : code,
    ),
    links:
      native?.urls ?? (nested.success ? nestedUrls : list(urls, separator)),
  });
}
