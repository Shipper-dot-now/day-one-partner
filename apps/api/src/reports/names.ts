import type { ReportDimension } from "@dop/core";
import {
  affiliates,
  type Database,
  programs,
  referralCodes,
  user,
} from "@dop/db";
import { and, eq, inArray } from "drizzle-orm";

type Lookup = { workspaceId: string; ids: string[] };

async function affiliateNames(db: Database, { workspaceId, ids }: Lookup) {
  const rows = await db
    .select({ id: affiliates.id, name: user.name, email: user.email })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(
      and(eq(affiliates.workspaceId, workspaceId), inArray(affiliates.id, ids)),
    );
  return rows.map((row) => [row.id, row.name || row.email] as const);
}

async function programNames(db: Database, { workspaceId, ids }: Lookup) {
  const rows = await db
    .select({ id: programs.id, name: programs.name })
    .from(programs)
    .where(
      and(eq(programs.workspaceId, workspaceId), inArray(programs.id, ids)),
    );
  return rows.map((row) => [row.id, row.name] as const);
}

async function linkNames(db: Database, { workspaceId, ids }: Lookup) {
  const rows = await db
    .select({ id: referralCodes.id, code: referralCodes.code })
    .from(referralCodes)
    .where(
      and(
        eq(referralCodes.workspaceId, workspaceId),
        inArray(referralCodes.id, ids),
      ),
    );
  return rows.map((row) => [row.id, row.code] as const);
}

const LOOKUPS: Partial<
  Record<
    ReportDimension,
    (db: Database, lookup: Lookup) => Promise<(readonly [string, string])[]>
  >
> = {
  affiliate: affiliateNames,
  program: programNames,
  link: linkNames,
};

/** Names for the ids a breakdown is keyed by; empty for other groupings. */
export async function rowNames(
  db: Database,
  input: { by: ReportDimension; workspaceId: string; keys: (string | null)[] },
): Promise<Map<string, string>> {
  const lookup = LOOKUPS[input.by];
  const ids = input.keys.filter((key): key is string => key !== null);
  if (!lookup || ids.length === 0) return new Map();
  return new Map(await lookup(db, { workspaceId: input.workspaceId, ids }));
}
