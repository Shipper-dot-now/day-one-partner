import {
  normalizeTrackingCode,
  pageReferralLink,
  referralLink,
} from "@dop/core";
import {
  affiliates,
  type Database,
  migrationRecords,
  programs,
  referralCodes,
} from "@dop/db";
import { firstPromoterParameter } from "@dop/migrations/source-promoters";
import { and, eq, sql } from "drizzle-orm";
export async function migrationLinks(db: Database, workspaceId: string) {
  const imported = await db
    .select({
      links: migrationRecords.legacyLinks,
      website: programs.websiteUrl,
      code: referralCodes.code,
      source: migrationRecords.source,
    })
    .from(migrationRecords)
    .innerJoin(
      affiliates,
      and(
        sql`${affiliates.id}::text = ${migrationRecords.targetId}`,
        eq(affiliates.workspaceId, workspaceId),
      ),
    )
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .innerJoin(referralCodes, eq(referralCodes.affiliateId, affiliates.id))
    .where(
      and(
        eq(migrationRecords.workspaceId, workspaceId),
        eq(migrationRecords.kind, "promoter"),
      ),
    )
    .limit(500);
  const links = new Map<string, string>();
  for (const row of imported)
    for (const original of row.links) {
      if (!links.has(original))
        links.set(original, referralLink(row.website, row.code));
      const url = new URL(original);
      const codes = linkParameters(row)
        .flatMap((key) => url.searchParams.getAll(key))
        .map(normalizeTrackingCode);
      if (codes.length && codes.every((code) => code === row.code)) {
        const destination = pageReferralLink({
          websiteUrl: row.website,
          target: original,
          code: row.code,
        });
        if (destination.ok) links.set(original, destination.url);
      }
    }
  return [...links].map(([original, destination]) => ({
    original,
    destination,
  }));
}
function linkParameters(row: { source: string; links: string[] }) {
  if (row.source === "firstpromoter" && row.links[0]) {
    try {
      return [firstPromoterParameter(row.links[0])];
    } catch {
      // Prepared canonical exports may not include a native default link.
    }
  }
  return ["ref", "via", "fpr", "deal"];
}
