import { normalizeTrackingCode } from "@dop/core";
import {
  type Executor,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  type SourcePromoter,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import { importCustomerProfile } from "../customer-records.ts";
import { importPromoter } from "../promoters.ts";
import { type ImportContext, MigrationConflict } from "../records.ts";
import type { BatchLookups } from "./commit-lookups.ts";
import { membershipId } from "./context.ts";
import { importSourceProgram, sourceCommissionColumns } from "./programs.ts";
import { sourceHistory } from "./source-history.ts";

/**
 * Imports one source record. The caller marks it processed once it's in,
 * together with the rest of its batch.
 */
export async function commitSourceRecord(
  tx: Executor,
  item: MigrationConnector,
  row: MigrationConnectorRecord,
  lookups: BatchLookups,
) {
  if (row.data.kind === "program") return importSourceProgram(tx, item, row);
  const ctx = await lookups.context(tx, row.programKey);
  if (row.data.kind === "promoter")
    await commitPromoter(ctx, lookups, { ...row, data: row.data });
  if (row.data.kind === "customer") {
    const profile = row.data.profile;
    const [link] = await tx
      .select({ issues: migrationConnectorRecords.issues })
      .from(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, item.id),
          eq(migrationConnectorRecords.kind, "link"),
          eq(
            migrationConnectorRecords.externalId,
            String(profile.original.link_id ?? ""),
          ),
        ),
      )
      .limit(1);
    await importCustomerProfile(
      ctx,
      {
        ...profile,
        promoterId: profile.promoterId
          ? membershipId(row.programKey, profile.promoterId)
          : null,
        campaign: row.programKey,
        requiresReview:
          profile.requiresReview ||
          row.issues.length > 0 ||
          Boolean(link?.issues.length),
      },
      item.source === "rewardful"
        ? await sourceHistory(tx, item, row)
        : undefined,
    );
  }
}

/** A promoter's codes at the source, their links' included. */
export function sourceCodesOf(
  lookups: BatchLookups,
  row: MigrationConnectorRecord & { data: SourcePromoter },
): Set<string> {
  const codes = new Set(row.data.promoter.codes);
  for (const data of lookups.linksOf(row))
    if (data.kind === "link" && data.code) codes.add(data.code);
  return codes;
}

async function commitPromoter(
  ctx: ImportContext,
  lookups: BatchLookups,
  row: MigrationConnectorRecord & { data: SourcePromoter },
) {
  if (lookups.importedElsewhere(row.externalId))
    throw new MigrationConflict(
      "This source referrer appears in a previous import under another account label. Reconcile that import before creating another membership or opening balance.",
    );
  const codes = sourceCodesOf(lookups, row);
  const urls = new Set(row.data.promoter.links);
  for (const data of lookups.linksOf(row))
    if (data.kind === "link" && data.url) urls.add(data.url);
  if (row.issues.length) throw new MigrationConflict(row.issues.join(" "));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.data.promoter.email))
    throw new MigrationConflict(
      "This source promoter needs a valid email address.",
    );
  validateLinkUrls(urls);
  const { payout, ...promoter } = row.data.promoter;
  const payoutDetails = payout ?? lookups.payoutOf(row.externalId);
  await importPromoter(
    ctx,
    {
      ...promoter,
      id: membershipId(row.programKey, row.externalId),
      sourceCampaign: row.programKey,
      codes: storedCodes(codes),
      links: [...urls],
    },
    {
      payout: payoutDetails,
      ...(row.data.rule
        ? { commission: sourceCommissionColumns(row.data.rule) }
        : {}),
    },
  );
}

/**
 * Codes are stored lowercase, the way visitors' codes are matched, so a
 * link with ?via=JohnDoe keeps crediting. A code another promoter already
 * holds in another case is held for review (reserveCode).
 */
function storedCodes(codes: Set<string>): string[] {
  const stored = new Set<string>();
  for (const code of codes) {
    const normalized = normalizeTrackingCode(code);
    if (!normalized)
      throw new MigrationConflict(
        "A source referral code is unsupported. Resolve it before replacing tracking.",
      );
    stored.add(normalized);
  }
  return [...stored];
}

function validateLinkUrls(urls: Set<string>) {
  for (const value of urls) {
    const url = URL.parse(value);
    if (!url || !["https:", "http:"].includes(url.protocol))
      throw new MigrationConflict(
        "A source referral link needs a valid website destination.",
      );
  }
}
