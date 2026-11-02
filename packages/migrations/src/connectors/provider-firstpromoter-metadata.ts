import type { MigrationRawRow, SourceProgram } from "@dop/db";
import { z } from "zod";
import { MigrationConflict } from "../records.ts";
import { firstpromoterPayouts } from "./provider-firstpromoter-payouts.ts";
import { safeSourceRows, sourceId, sourceRecords } from "./provider-shared.ts";
import type { SourcePageInput, SourceRecord, SourceTask } from "./types.ts";

/** FirstPromoter returns at most 50 campaigns a page; payouts take 100. */
const PER_PAGE: Record<string, string> = { campaigns: "50", payouts: "100" };

export async function firstpromoterMetadataPage({
  task,
  request,
}: SourcePageInput) {
  const paginated = task.resource !== "rewards";
  const { body, headers } = await request(
    `/${task.resource}`,
    paginated
      ? { page: task.cursor ?? "1", per_page: PER_PAGE[task.resource] ?? "50" }
      : undefined,
  );
  const records =
    task.resource === "payouts"
      ? await firstpromoterPayouts(body, request)
      : firstpromoterMetadataRecords(task.resource, body);
  return {
    records,
    tasks: task.resource === "payouts" ? payoutMethodTasks(records) : [],
    next: paginated
      ? nextMetadataTask(task, headers, safeSourceRows(body).length)
      : null,
  };
}

/**
 * FirstPromoter only lists payout methods one promoter at a time, so they're
 * read for promoters who've been paid: the ones who have set one up.
 */
function payoutMethodTasks(records: SourceRecord[]): SourceTask[] {
  const promoters = new Set(
    records.flatMap((r) => (r.kind === "payout" ? [r.promoterId] : [])),
  );
  return [...promoters].map((parentId) => ({
    resource: "payout_methods",
    parentId,
    cursor: null,
  }));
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
    // Its terms come from its rewards, read separately; once everything is
    // read, preparing the import sets them or says why they can't be copied.
    rule: null,
    issues: [],
  };
}

function rewardConfig(row: MigrationRawRow): SourceRecord {
  return {
    kind: "configuration",
    id: `rewards:${sourceId.parse(row.id)}`,
    programId: "unresolved",
    original: row,
    issues: [],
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
  if (resource === "rewards")
    return rows.flatMap((row) =>
      sourceRecords("reward", row, (record) => [rewardConfig(record)]),
    );
  return [];
}

/** A campaign's reward links; null fields mean "all", as absent ones do. */
const rewardAssociations = z.object({
  rewards_for_promoters: z
    .array(
      z.object({
        reward_id: sourceId,
        apply_on: z.string().nullish(),
        product_ids: z.array(z.number().int()).nullish(),
        reward: z.object({ name: z.string().nullish() }).nullish(),
      }),
    )
    .nullish(),
});

function associations(row: MigrationRawRow) {
  return rewardAssociations.parse(row).rewards_for_promoters ?? [];
}

export function campaignRewardIds(row: MigrationRawRow): string[] {
  return [...new Set(associations(row).map((reward) => reward.reward_id))];
}

/** The reward's name as the company sees it in FirstPromoter, if given. */
export function campaignRewardName(
  row: MigrationRawRow,
  rewardId: string,
): string | null {
  const found = associations(row).find((r) => r.reward_id === rewardId);
  return found?.reward?.name?.trim() || null;
}

export function campaignRewardScopeIssues(row: MigrationRawRow): string[] {
  return associations(row).flatMap((association) => [
    ...(association.apply_on && association.apply_on !== "all"
      ? ["FirstPromoter reward applies to a specific billing interval."]
      : []),
    ...(association.product_ids?.length
      ? ["FirstPromoter reward applies only to selected products."]
      : []),
  ]);
}
