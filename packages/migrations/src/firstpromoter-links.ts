import { z } from "zod";
import { MigrationConflict } from "./records.ts";

export const FIRST_PROMOTER_PARAMETERS = [
  "fpr",
  "via",
  "fp_ref",
  "deal",
  "ref",
  "_from",
  "_by",
  "_go",
] as const;
const Link = z.object({ campaign: z.string(), url: z.url() });
export function firstPromoterParameter(url: string) {
  const params = new URL(url).searchParams;
  const present = FIRST_PROMOTER_PARAMETERS.filter((key) => params.has(key));
  const values = present.flatMap((key) => params.getAll(key));
  // The same code repeated is still one code; different codes are not.
  if (
    !values.length ||
    new Set(values).size !== 1 ||
    values.some((code) => !code)
  )
    throw new MigrationConflict(
      "The FirstPromoter link needs one unambiguous supported referral code. Correct the link and upload a new file before previewing again.",
    );
  return present[0] ?? "";
}
export function firstPromoterLinks(row: Record<string, unknown>) {
  if (!row.default_referral_link) return null;
  const defaultUrl = z.url().parse(row.default_referral_link);
  const defaultParameter = firstPromoterParameter(defaultUrl);
  const links = row.all_referral_links
    ? z.array(Link).parse(JSON.parse(z.string().parse(row.all_referral_links)))
    : [];
  if (links.some((link) => link.campaign !== row.default_campaign))
    throw new MigrationConflict(
      "Separate FirstPromoter campaign memberships before importing their links.",
    );
  const urls = [...new Set([defaultUrl, ...links.map((link) => link.url)])];
  const codes = urls.map((url, index) => {
    try {
      const params = new URL(url).searchParams;
      const parameter = params.has(defaultParameter)
        ? defaultParameter
        : firstPromoterParameter(url);
      const values = params.getAll(parameter);
      if (values.length !== 1 || !values[0])
        throw new MigrationConflict(
          "Source link contains an invalid referral code.",
        );
      return values[0];
    } catch {
      throw new MigrationConflict(
        `FirstPromoter link ${index + 1} needs one unambiguous supported referral code. Correct the link and upload a new file before previewing again.`,
      );
    }
  });
  return { urls, codes: [...new Set(codes)] };
}
