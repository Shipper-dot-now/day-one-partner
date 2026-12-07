import { normalizeTrackingCode } from "@dop/core";
import {
  affiliates,
  type Executor,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationRecords,
  referralCodes,
  type SourcePromoter,
} from "@dop/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { BatchLookups } from "./commit-lookups.ts";
import { sourceCodesOf } from "./commit-records.ts";
import { membershipId } from "./context.ts";
import { flagPromoters } from "./flag-promoters.ts";

type Promoter = MigrationConnectorRecord & { data: SourcePromoter };
type Wanted = { row: Promoter; affiliateId: string; code: string };

/**
 * Codes that affiliates imported earlier have at the source but not here: a
 * link made there since, or one an earlier reading left out (a Tolt
 * partner's ID). Applying a later read otherwise leaves affiliates already
 * in as they are; a code only adds a way to credit them. A code someone
 * else holds, or that tracking can't read, is flagged on the record.
 */
export async function addLaterCodes(
  tx: Executor,
  item: MigrationConnector,
  input: { rows: MigrationConnectorRecord[]; lookups: BatchLookups },
) {
  const imported = input.rows.filter(
    (row): row is Promoter =>
      row.processed && row.data.kind === "promoter" && !row.issues.length,
  );
  if (!imported.length) return;
  const holders = await importedAffiliates(tx, item, imported);
  const wanted: Wanted[] = [];
  for (const row of imported) {
    const affiliateId = holders.get(
      membershipId(row.programKey, row.externalId),
    );
    // An affiliate removed here since isn't brought back by a code.
    if (!affiliateId) continue;
    for (const raw of sourceCodesOf(input.lookups, row)) {
      const code = normalizeTrackingCode(raw);
      if (code) wanted.push({ row, affiliateId, code });
      else
        await flag(
          tx,
          item,
          row,
          "A source referral code is unsupported. Resolve it before replacing tracking.",
        );
    }
  }
  if (!wanted.length) return;
  await tx
    .insert(referralCodes)
    .values(
      wanted.map(({ affiliateId, code }) => ({
        workspaceId: item.workspaceId,
        affiliateId,
        code,
      })),
    )
    .onConflictDoNothing({
      target: [referralCodes.workspaceId, referralCodes.code],
    });
  const held = await tx
    .select({
      code: referralCodes.code,
      affiliateId: referralCodes.affiliateId,
    })
    .from(referralCodes)
    .where(
      and(
        eq(referralCodes.workspaceId, item.workspaceId),
        inArray(
          referralCodes.code,
          wanted.map((w) => w.code),
        ),
      ),
    );
  const holderOf = new Map(held.map((row) => [row.code, row.affiliateId]));
  for (const { row, affiliateId, code } of wanted)
    if (holderOf.get(code) !== affiliateId)
      await flag(
        tx,
        item,
        row,
        `Referral code ${code} belongs to another promoter.`,
      );
}

/** The affiliate each promoter was imported as, by membership ID. */
async function importedAffiliates(
  tx: Executor,
  item: MigrationConnector,
  rows: Promoter[],
) {
  const found = await tx
    .select({ id: migrationRecords.externalId, affiliateId: affiliates.id })
    .from(migrationRecords)
    .innerJoin(
      affiliates,
      and(
        sql`${affiliates.id}::text = ${migrationRecords.targetId}`,
        eq(affiliates.workspaceId, item.workspaceId),
      ),
    )
    .where(
      and(
        eq(migrationRecords.workspaceId, item.workspaceId),
        eq(migrationRecords.source, item.source),
        eq(migrationRecords.sourceAccount, item.sourceAccount ?? ""),
        eq(migrationRecords.livemode, item.livemode),
        eq(migrationRecords.kind, "promoter"),
        inArray(
          migrationRecords.externalId,
          rows.map((row) => membershipId(row.programKey, row.externalId)),
        ),
      ),
    );
  return new Map(found.map((row) => [row.id, row.affiliateId]));
}

const flag = (
  tx: Executor,
  item: MigrationConnector,
  row: Promoter,
  issue: string,
) =>
  flagPromoters(tx, item, {
    programKey: row.programKey,
    promoterIds: [row.externalId],
    issue,
  });
