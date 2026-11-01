import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
  type SourceProgram,
} from "@dop/db";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { z } from "zod";
import { campaignRewardIds } from "./provider-firstpromoter-metadata.ts";

const OVERRIDE =
  "This promoter earns under a different FirstPromoter reward than their campaign. Confirm an equivalent program before activation.";

const membership = z.object({
  promoter_id: z.string(),
  reward_ids: z.array(z.string()),
});

const sameRewards = (left: string[], right: string[]) =>
  left.length === right.length && left.every((id) => right.includes(id));

/**
 * Flags the campaign's promoters whose membership earns under other rewards
 * than the campaign's. FirstPromoter doesn't always mark these customized,
 * and the destination program would pay them the campaign's rate.
 */
export async function flagFirstpromoterRewardOverrides(
  tx: Executor,
  item: MigrationConnector,
  program: SourceProgram,
): Promise<void> {
  if (item.source !== "firstpromoter" || !program.original) return;
  const campaign = campaignRewardIds(program.original);
  const rows = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "configuration"),
        eq(migrationConnectorRecords.programKey, program.id),
        like(migrationConnectorRecords.externalId, "membership:%"),
      ),
    );
  const overridden = rows.flatMap(({ data }) => {
    if (data.kind !== "configuration") return [];
    const parsed = membership.safeParse(data.original);
    return parsed.success && !sameRewards(parsed.data.reward_ids, campaign)
      ? [parsed.data.promoter_id]
      : [];
  });
  if (!overridden.length) return;
  await tx
    .update(migrationConnectorRecords)
    .set({
      issues: sql`array_append(${migrationConnectorRecords.issues}, ${OVERRIDE})`,
      data: sql`jsonb_set(${migrationConnectorRecords.data}, '{issues}', coalesce(${migrationConnectorRecords.data}->'issues', '[]'::jsonb) || to_jsonb(${OVERRIDE}::text))`,
    })
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "promoter"),
        eq(migrationConnectorRecords.programKey, program.id),
        inArray(migrationConnectorRecords.externalId, overridden),
        sql`not (${OVERRIDE} = any(${migrationConnectorRecords.issues}))`,
      ),
    );
}
