import { z } from "zod";
import { MigrationConflict } from "./records.ts";

const keys = ["ref", "via", "fpr", "deal"];
const Link = z.object({ campaign: z.string(), url: z.url() });
export function firstPromoterParameter(url: string) {
  const params = new URL(url).searchParams;
  const present = keys.filter((key) => params.has(key));
  const codes = present.flatMap((key) => params.getAll(key));
  if (!codes.length || new Set(codes).size !== 1 || codes.some((code) => !code))
    throw new MigrationConflict(
      "The FirstPromoter default link needs one unambiguous ref, via, fpr or deal code. Correct default_referral_link and upload a new file before previewing again.",
    );
  return present[0] ?? "";
}
export function firstPromoterLinks(row: Record<string, unknown>) {
  if (!row.default_referral_link) return null;
  const defaultUrl = z.url().parse(row.default_referral_link);
  const parameter = firstPromoterParameter(defaultUrl);
  const links = row.all_referral_links
    ? z.array(Link).parse(JSON.parse(z.string().parse(row.all_referral_links)))
    : [];
  if (links.some((link) => link.campaign !== row.default_campaign))
    throw new MigrationConflict(
      "Separate FirstPromoter campaign memberships before importing their links.",
    );
  const urls = [...new Set([defaultUrl, ...links.map((link) => link.url)])];
  const codes = urls.map((url, index) => {
    const values = new URL(url).searchParams.getAll(parameter);
    if (
      !values.length ||
      values.some((value) => !value) ||
      new Set(values).size !== 1
    )
      throw new MigrationConflict(
        `FirstPromoter link ${index + 1} needs one ${parameter} code, matching the parameter in default_referral_link. Correct the link and upload a new file before previewing again.`,
      );
    return values[0] ?? "";
  });
  return { urls, codes: [...new Set(codes)] };
}
