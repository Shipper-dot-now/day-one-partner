import type {
  Executor,
  MigrationConnector,
  MigrationRawRow,
  SourceProgram,
} from "@dop/db";
import { migrationConnectorRecords } from "@dop/db";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { firstpromoterRule } from "./firstpromoter-rule.ts";
import {
  campaignRewardIds,
  campaignRewardScopeIssues,
} from "./provider-firstpromoter-metadata.ts";
import { canonicalFingerprint, withoutStats } from "./stable-terms.ts";

const reward = z.object({
  id: z.union([z.string(), z.number().int().safe()]).transform(String),
  promoter_reward_type: z.string().nullable().optional(),
  new_customers_only: z.boolean().optional(),
  schemas: z
    .array(
      z.object({
        unit: z.string(),
        flat_amount: z.boolean(),
        rules: z.array(z.record(z.string(), z.json())).optional(),
      }),
    )
    .optional(),
});

export async function deriveFirstpromoterProgram(
  tx: Executor,
  item: MigrationConnector,
  program: SourceProgram,
): Promise<SourceProgram> {
  if (item.source !== "firstpromoter" || !program.original) return program;
  const ids = campaignRewardIds(program.original);
  const configs = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.workspaceId, item.workspaceId),
        eq(migrationConnectorRecords.kind, "configuration"),
      ),
    );
  const rewards = configs.flatMap(({ data }) =>
    firstpromoterRewardFromConfiguration(data, ids),
  );
  const rewardRows = configs.flatMap(({ data }) =>
    data.kind === "configuration" &&
    data.id.startsWith("rewards:") &&
    ids.includes(String(data.original.id))
      ? [data.original]
      : [],
  );
  const rule =
    ids.length === 1 && rewardRows.length === 1
      ? firstpromoterRule(program.original, rewardRows[0])
      : null;
  const blockingReasons = firstpromoterUnsupportedReasons(
    program.original,
    rewards,
    rule !== null,
  );
  const cookieDays = cookieLifetime(program.original);
  const issues = [
    ...(cookieDays === null
      ? ["FirstPromoter did not provide a valid campaign cookie lifetime."]
      : []),
    ...(rewards.length !== ids.length
      ? ["One or more FirstPromoter campaign rewards could not be read."]
      : []),
    ...(rule || blockingReasons.length
      ? []
      : [
          "FirstPromoter reward terms are unavailable; confirm the source rule.",
        ]),
    ...campaignRewardScopeIssues(program.original),
    ...blockingReasons.map(
      (reason) =>
        `This FirstPromoter reward setup cannot be represented: ${reason}`,
    ),
  ];
  return {
    ...program,
    websiteUrl: landingUrl(program.original) ?? program.websiteUrl,
    rule,
    issues,
    blockingReasons,
    termsFingerprint: canonicalFingerprint({
      campaign: withoutStats(program.original),
      rewards: configs
        .filter(
          ({ data }) =>
            data.kind === "configuration" &&
            data.id.startsWith("rewards:") &&
            ids.includes(String(data.original.id)),
        )
        .sort((left, right) => left.data.id.localeCompare(right.data.id)),
    }),
  };
}

export function firstpromoterRewardFromConfiguration(
  data: { kind: string; original?: MigrationRawRow; id: string },
  ids: string[],
) {
  if (
    data.kind !== "configuration" ||
    !data.id.startsWith("rewards:") ||
    !data.original
  )
    return [];
  const parsed = reward.safeParse(data.original);
  return parsed.success && ids.includes(parsed.data.id) ? [parsed.data] : [];
}

export function firstpromoterUnsupportedReasons(
  campaign: MigrationRawRow,
  rewards: z.infer<typeof reward>[],
  /** The rewards map to a supported rule (a first-sales step is allowed). */
  supportedSteps = false,
) {
  const reasons: string[] = [];
  reasons.push(...campaignRewardScopeIssues(campaign));
  if (campaignRewardIds(campaign).length > 1)
    reasons.push("multiple campaign rewards are active");
  for (const row of rewards)
    reasons.push(...rewardReasons(row, supportedSteps));
  return [...new Set(reasons)];
}

function rewardReasons(row: z.infer<typeof reward>, supportedSteps: boolean) {
  const reasons: string[] = [];
  if (row.promoter_reward_type && row.promoter_reward_type !== "sale")
    reasons.push(`reward ${row.id} uses ${row.promoter_reward_type} rewards`);
  if (row.new_customers_only)
    reasons.push(`reward ${row.id} applies only to new customers`);
  const schemas = row.schemas ?? [];
  if (schemas.length > 1 && !supportedSteps)
    reasons.push(`reward ${row.id} has multiple reward steps`);
  if (!supportedSteps && schemas.some((schema) => schema.rules?.length))
    reasons.push(`reward ${row.id} depends on conditional reward rules`);
  if (schemas.some((schema) => schema.unit !== "cash"))
    reasons.push(`reward ${row.id} is not a cash commission`);
  return reasons;
}

function cookieLifetime(row: MigrationRawRow): number | null {
  const value = row.visitor_cookie_life;
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

function landingUrl(row: MigrationRawRow): string | null {
  return typeof row.landing_url === "string" ? row.landing_url : null;
}
