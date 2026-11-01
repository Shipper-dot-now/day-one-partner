import { TRACKING_PARAMETERS } from "@dop/core";
import type { MigrationRawRow } from "@dop/db";
import { z } from "zod";
import { discountCodeRecord } from "./discount-codes.ts";
import type { SourceRecord } from "./types.ts";

// A Tolt partner's links and promotion codes.

const text = z.string().nullable();

const readable = (param: string) =>
  (TRACKING_PARAMETERS as readonly string[]).includes(param);

function linkIssues(r: { param: string | null; campaign_id: string | null }) {
  return [
    ...(r.campaign_id
      ? [
          "This is a campaign-managed link. Confirm its redirect before retiring Tolt.",
        ]
      : []),
    ...(r.param && !readable(r.param)
      ? [
          `This link uses ?${r.param}=, which the tracking script doesn't read, so it would stop crediting. Point it at ?via= or set data-referral-param="${r.param}" on the script.`,
        ]
      : []),
  ];
}

/**
 * A partner's promotion code. Codes on a group or program aren't anyone's,
 * and inactive ones credit nobody.
 */
export function promotionCodes(row: MigrationRawRow): SourceRecord[] {
  const r = z
    .object({
      code: z.string(),
      active: z.boolean().nullish(),
      entity_type: text.optional(),
      partner_id: text,
    })
    .parse(row);
  if (r.active === false || !r.partner_id || r.entity_type !== "partner")
    return [];
  return [discountCodeRecord({ promoterId: r.partner_id, code: r.code })];
}

export function links(row: MigrationRawRow): SourceRecord[] {
  const r = z
    .object({
      id: z.string(),
      value: text,
      param: text,
      status: text.optional(),
      partner_id: text,
      program_id: text,
      campaign_id: text,
    })
    .parse(row);
  // A disabled link credits nobody in Tolt; it mustn't start again here.
  if (r.status && r.status !== "active") return [];
  return [
    {
      kind: "link",
      id: r.id,
      programId: r.program_id ?? "",
      promoterId: r.partner_id ?? "",
      code: r.value,
      ...(r.param ? { parameter: r.param } : {}),
      url: "",
      issues: linkIssues(r),
    },
  ];
}
