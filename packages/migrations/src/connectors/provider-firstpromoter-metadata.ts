import type { MigrationRawRow, SourceProgram } from "@dop/db";
import { z } from "zod";
import { MigrationConflict } from "../records.ts";
import { safeSourceRows, sourceId, sourceRecords } from "./provider-shared.ts";
import type { SourcePageInput, SourceRecord, SourceTask } from "./types.ts";

export async function firstpromoterMetadataPage({
  task,
  request,
}: SourcePageInput) {
  const paginated = task.resource !== "rewards";
  const { body, headers } = await request(
    `/${task.resource}`,
    paginated ? { page: task.cursor ?? "1", per_page: "50" } : undefined,
  );
  return {
    records: firstpromoterMetadataRecords(task.resource, body),
    next: paginated
      ? nextMetadataTask(task, headers, safeSourceRows(body).length)
      : null,
  };
}

function nextMetadataTask(task: SourceTask, headers: Headers, length: number) {
  const link = headers.get("link");
  const nextLink = link?.match(/<([^>]+)>;\s*rel="?next"?/);
  if (nextLink?.[1]) {
    const cursor = URL.parse(
      nextLink[1],
      "https://api.firstpromoter.com",
    )?.searchParams.get("page");
    if (
      !cursor ||
      !/^[1-9]\d*$/.test(cursor) ||
      BigInt(cursor) <= BigInt(task.cursor ?? "1")
    )
      throw new MigrationConflict(
        "The source API repeated its pagination cursor. Check the source account or use exports.",
      );
    return { ...task, cursor };
  }
  if (link !== null || !length) return null;
  return { ...task, cursor: String(BigInt(task.cursor ?? "1") + 1n) };
}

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
