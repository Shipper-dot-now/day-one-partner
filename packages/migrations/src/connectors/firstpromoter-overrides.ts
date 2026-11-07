import {
  type Executor,
  type MigrationConnector,
  type MigrationRawRow,
  migrationConnectorRecords,
  type SourceProgram,
  type SourceRule,
} from "@dop/db";
import { and, eq, like, sql } from "drizzle-orm";
import { z } from "zod";
import { firstpromoterRule } from "./firstpromoter-rule.ts";
import { flagPromoters } from "./flag-promoters.ts";
import { campaignRewardIds } from "./provider-firstpromoter-metadata.ts";
import { canonicalFingerprint } from "./stable-terms.ts";

const OVERRIDE =
  "This promoter earns under a different FirstPromoter reward than their campaign, and it can't be copied as a custom rate. Confirm an equivalent program before activation.";

const membership = z.object({
  promoter_id: z.string(),
  reward_ids: z.array(z.string()),
});

/** A promoter imported at their own reward, as their custom rate. */
export type CustomRate = { promoterId: string; rule: SourceRule };

const sameRewards = (left: string[], right: string[]) =>
  left.length === right.length && left.every((id) => right.includes(id));

async function configurations(
  tx: Executor,
  input: { item: MigrationConnector; programKey: string | null; like: string },
) {
  const rows = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, input.item.id),
        eq(migrationConnectorRecords.kind, "configuration"),
        input.programKey === null
          ? undefined
          : eq(migrationConnectorRecords.programKey, input.programKey),
        like(migrationConnectorRecords.externalId, input.like),
      ),
    );
  return rows.flatMap(({ data }) =>
    data.kind === "configuration" ? [data.original] : [],
  );
}

/**
 * Promoters whose campaign membership earns under other rewards than the
 * campaign's. FirstPromoter doesn't always mark these customized, and the
 * destination program would pay them the campaign's rate. One reward that
 * maps to a rule is carried across as the affiliate's custom rate (stored
 * on the promoter record); anything else is flagged for review.
 */
export async function applyFirstpromoterRewardOverrides(
  tx: Executor,
  item: MigrationConnector,
  program: SourceProgram,
): Promise<CustomRate[]> {
  if (item.source !== "firstpromoter" || !program.original) return [];
  const campaign = campaignRewardIds(program.original);
  const memberships = await configurations(tx, {
    item,
    programKey: program.id,
    like: "membership:%",
  });
  const rewards = await configurations(tx, {
    item,
    programKey: null,
    like: "rewards:%",
  });
  const rates: CustomRate[] = [];
  const flagged: string[] = [];
  for (const original of memberships) {
    const parsed = membership.safeParse(original);
    if (!parsed.success || sameRewards(parsed.data.reward_ids, campaign))
      continue;
    const rule = singleRewardRule(program, parsed.data.reward_ids, rewards);
    if (!rule) flagged.push(parsed.data.promoter_id);
    else if (!sameRule(rule, program.rule))
      rates.push({ promoterId: parsed.data.promoter_id, rule });
  }
  await flagPromoters(tx, item, {
    programKey: program.id,
    promoterIds: flagged,
    issue: OVERRIDE,
  });
  await storeCustomRates(tx, item, { programKey: program.id, rates });
  return rates.sort((left, right) =>
    left.promoterId.localeCompare(right.promoterId),
  );
}

function singleRewardRule(
  program: SourceProgram,
  rewardIds: string[],
  rewards: MigrationRawRow[],
): SourceRule | null {
  const [id] = rewardIds;
  if (rewardIds.length !== 1 || !program.original) return null;
  const rows = rewards.filter((row) => String(row.id) === id);
  return rows.length === 1
    ? firstpromoterRule(program.original, rows[0])
    : null;
}

function sameRule(rule: SourceRule, other: SourceRule | null) {
  return (
    other !== null && canonicalFingerprint(rule) === canonicalFingerprint(other)
  );
}

/** Records each promoter's custom rate, clearing ones that no longer apply. */
async function storeCustomRates(
  tx: Executor,
  item: MigrationConnector,
  input: { programKey: string; rates: CustomRate[] },
) {
  const { data } = migrationConnectorRecords;
  const promoters = and(
    eq(migrationConnectorRecords.connectorId, item.id),
    eq(migrationConnectorRecords.kind, "promoter"),
    eq(migrationConnectorRecords.programKey, input.programKey),
  );
  await tx
    .update(migrationConnectorRecords)
    .set({ data: sql`${data} - 'rule'` })
    .where(and(promoters, sql`${data} -> 'rule' is not null`));
  for (const rate of input.rates)
    await tx
      .update(migrationConnectorRecords)
      .set({
        data: sql`jsonb_set(${data}, '{rule}', ${JSON.stringify(rate.rule)}::jsonb)`,
      })
      .where(
        and(
          promoters,
          eq(migrationConnectorRecords.externalId, rate.promoterId),
        ),
      );
}
