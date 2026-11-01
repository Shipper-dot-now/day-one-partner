import { normalizeTrackingCode } from "@dop/core";
import {
  type Executor,
  type MigrationConnector,
  type MigrationConnectorRecord,
  migrationConnectorRecords,
  migrationRecords,
  type SourcePromoter,
} from "@dop/db";
import { and, eq, ne, sql } from "drizzle-orm";
import { importCustomerProfile } from "../customer-records.ts";
import { importPromoter } from "../promoters.ts";
import { type ImportContext, MigrationConflict } from "../records.ts";
import { importContext, membershipId } from "./context.ts";
import { sourcePayoutMethod } from "./payout-methods.ts";
import { importSourceProgram } from "./programs.ts";

export async function commitSourceRecord(
  tx: Executor,
  item: MigrationConnector,
  row: MigrationConnectorRecord,
) {
  if (row.data.kind === "program") return importSourceProgram(tx, item, row);
  const ctx = await importContext(tx, item, row.programKey);
  if (row.data.kind === "promoter")
    await commitPromoter(ctx, item, { ...row, data: row.data });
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
    await importCustomerProfile(ctx, {
      ...profile,
      promoterId: profile.promoterId
        ? membershipId(row.programKey, profile.promoterId)
        : null,
      campaign: row.programKey,
      requiresReview:
        profile.requiresReview ||
        row.issues.length > 0 ||
        Boolean(link?.issues.length),
    });
  }
  await tx
    .update(migrationConnectorRecords)
    .set({ processed: true })
    .where(
      and(
        eq(migrationConnectorRecords.id, row.id),
        eq(migrationConnectorRecords.workspaceId, item.workspaceId),
      ),
    );
}

async function commitPromoter(
  ctx: ImportContext,
  item: MigrationConnector,
  row: MigrationConnectorRecord & { data: SourcePromoter },
) {
  const tx = ctx.tx;
  await checkLegacyImport(ctx, row.externalId);
  const links = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "link"),
        eq(migrationConnectorRecords.programKey, row.programKey),
        sql`${migrationConnectorRecords.data}->>'promoterId' = ${row.externalId}`,
      ),
    );
  const codes = new Set(row.data.promoter.codes);
  const urls = new Set(row.data.promoter.links);
  for (const { data } of links)
    if (data.kind === "link") {
      if (data.code) codes.add(data.code);
      if (data.url) urls.add(data.url);
    }
  if (row.issues.length) throw new MigrationConflict(row.issues.join(" "));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.data.promoter.email))
    throw new MigrationConflict(
      "This source promoter needs a valid email address.",
    );
  validateLinkUrls(urls);
  const { payout, ...promoter } = row.data.promoter;
  const payoutDetails =
    payout ?? (await sourcePayoutMethod(tx, item, row.externalId));
  await importPromoter(
    ctx,
    {
      ...promoter,
      id: membershipId(row.programKey, row.externalId),
      sourceCampaign: row.programKey,
      codes: storedCodes(codes),
      links: [...urls],
    },
    { payout: payoutDetails },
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

async function checkLegacyImport(ctx: ImportContext, sourceId: string) {
  const [legacy] = await ctx.tx
    .select({ id: migrationRecords.id })
    .from(migrationRecords)
    .where(
      and(
        eq(migrationRecords.workspaceId, ctx.workspaceId),
        eq(migrationRecords.source, ctx.input.source),
        eq(migrationRecords.kind, "promoter"),
        eq(migrationRecords.externalId, sourceId),
        eq(migrationRecords.livemode, ctx.input.livemode),
        ne(migrationRecords.sourceAccount, ctx.input.sourceAccount),
      ),
    )
    .limit(1);
  if (legacy)
    throw new MigrationConflict(
      "This source referrer appears in a previous import under another account label. Reconcile that import before creating another membership or opening balance.",
    );
}
