import {
  affiliates,
  type Executor,
  type MigrationConnector,
  migrationRecords,
  user,
} from "@dop/db";
import { and, asc, eq, gt, sql } from "drizzle-orm";

/** People emailed per step; their emails and the next step share a transaction. */
export const TELL_PAGE = 50;

/**
 * The approved affiliates an import brought in, from its source account:
 * whom "Tell your affiliates" emails. One row per person, so someone in
 * two of the company's programs gets one email.
 */
function recipients(item: MigrationConnector) {
  return and(
    eq(migrationRecords.workspaceId, item.workspaceId),
    eq(migrationRecords.source, item.source),
    eq(migrationRecords.sourceAccount, item.sourceAccount ?? ""),
    eq(migrationRecords.livemode, item.livemode),
    eq(migrationRecords.kind, "promoter"),
    eq(affiliates.workspaceId, item.workspaceId),
    eq(affiliates.status, "approved"),
  );
}

/** How many people "Tell your affiliates" would email. */
export async function affiliatesToTell(
  db: Executor,
  item: MigrationConnector,
): Promise<number> {
  if (!item.sourceAccount) return 0;
  const [row] = await db
    .select({ total: sql<number>`count(distinct ${user.id})::int` })
    .from(migrationRecords)
    .innerJoin(
      affiliates,
      sql`${affiliates.id}::text = ${migrationRecords.targetId}`,
    )
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(recipients(item));
  return row?.total ?? 0;
}

/** The next people to email, after the last one emailed. */
export function nextRecipients(
  db: Executor,
  item: MigrationConnector,
  after: string | null,
) {
  return db
    .selectDistinct({ id: user.id, email: user.email, name: user.name })
    .from(migrationRecords)
    .innerJoin(
      affiliates,
      sql`${affiliates.id}::text = ${migrationRecords.targetId}`,
    )
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(and(recipients(item), after ? gt(user.id, after) : undefined))
    .orderBy(asc(user.id))
    .limit(TELL_PAGE);
}
