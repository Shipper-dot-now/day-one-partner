import type { MigrationRawRow, SourceProgram } from "@dop/db";
import { z } from "zod";
import { safeSourceRows, sourceId, sourceRecords } from "./provider-shared.ts";
import type { SourceRecord } from "./types.ts";

const campaign = z.object({
  id: sourceId,
  name: z.string(),
  landing_url: z.string().nullable().optional(),
  visitor_cookie_life: z.number().int().nullable().optional(),
  ref_token_param: z.string().nullable().optional(),
});

function program(row: MigrationRawRow): SourceProgram {
  const source = campaign.parse(row);
  const websiteUrl = source.landing_url ?? null;
  return {
    kind: "program",
    id: source.id,
    name: source.name,
    websiteUrl,
    original: row,
    rule: null,
    issues: [
      "FirstPromoter campaign commission terms require reward configuration and payout evidence before they can be copied.",
    ],
  };
}

function config(
  resource: "rewards" | "payouts",
  row: MigrationRawRow,
): SourceRecord {
  const id = sourceId.parse(row.id);
  return {
    kind: "configuration",
    id: `${resource}:${id}`,
    programId:
      typeof row.campaign_id === "string" ? row.campaign_id : "unresolved",
    original: row,
    issues:
      resource === "payouts"
        ? [
            "FirstPromoter payout records do not identify included commissions; reconcile payout totals with the source report before importing balances.",
          ]
        : [],
  };
}

function campaignRecords(row: MigrationRawRow): SourceRecord[] {
  const data = program(row);
  return [
    data,
    {
      kind: "configuration",
      id: `campaigns:${data.id}`,
      programId: data.id,
      original: row,
      issues: [],
    },
  ];
}

export function firstpromoterMetadataRecords(
  resource: string,
  body: unknown,
): SourceRecord[] {
  const rows = safeSourceRows(body);
  if (resource === "campaigns")
    return rows.flatMap((row) =>
      sourceRecords("campaign", row, campaignRecords),
    );
  if (resource === "rewards" || resource === "payouts")
    return rows.flatMap((row) =>
      sourceRecords(resource.slice(0, -1), row, (record) => [
        config(resource, record),
      ]),
    );
  return [];
}

export function campaignRewardIds(row: MigrationRawRow): string[] {
  const associations = z
    .object({
      rewards_for_promoters: z
        .array(
          z.object({
            reward_id: sourceId,
            apply_on: z.string().optional(),
            product_ids: z.array(z.number().int()).optional(),
          }),
        )
        .optional(),
    })
    .parse(row).rewards_for_promoters;
  return [...new Set(associations?.map((reward) => reward.reward_id) ?? [])];
}

export function campaignRewardScopeIssues(row: MigrationRawRow): string[] {
  const associations = z
    .object({
      rewards_for_promoters: z
        .array(
          z.object({
            apply_on: z.string().optional(),
            product_ids: z.array(z.number().int()).optional(),
          }),
        )
        .optional(),
    })
    .parse(row).rewards_for_promoters;
  return (associations ?? []).flatMap((association) => [
    ...(association.apply_on && association.apply_on !== "all"
      ? ["FirstPromoter reward applies to a specific billing interval."]
      : []),
    ...(association.product_ids?.length
      ? ["FirstPromoter reward applies only to selected products."]
      : []),
  ]);
}
