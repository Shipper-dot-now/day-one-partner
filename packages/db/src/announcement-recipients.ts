import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { affiliates } from "./schema/affiliates.ts";
import { announcementSubscriptions } from "./schema/announcements.ts";
import { user } from "./schema/auth.ts";

/** People emailed per step; their emails and the next step share a transaction. */
export const ANNOUNCEMENT_PAGE = 50;

/** Whom an announcement goes to: all programs, or one. */
export type AnnouncementScope = {
  workspaceId: string;
  programId: string | null;
};

/**
 * The company's approved affiliates, in one program or all, who haven't
 * stopped its announcements. Someone in two of its programs is one person.
 */
function audience(scope: AnnouncementScope) {
  return and(
    eq(affiliates.workspaceId, scope.workspaceId),
    eq(affiliates.status, "approved"),
    scope.programId ? eq(affiliates.programId, scope.programId) : undefined,
    isNull(announcementSubscriptions.stoppedAt),
  );
}

/** How many people an announcement would go to. */
export async function announcementAudience(
  db: Executor,
  scope: AnnouncementScope,
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(distinct ${user.id})::int` })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId))
    .leftJoin(
      announcementSubscriptions,
      and(
        eq(announcementSubscriptions.workspaceId, affiliates.workspaceId),
        eq(announcementSubscriptions.userId, affiliates.userId),
      ),
    )
    .where(audience(scope));
  return row?.total ?? 0;
}

/** The next people to email, after the last one emailed (a user id). */
export function nextAnnouncementRecipients(
  db: Executor,
  scope: AnnouncementScope,
  after: string | null,
) {
  return db
    .selectDistinct({ id: user.id, email: user.email, name: user.name })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId))
    .leftJoin(
      announcementSubscriptions,
      and(
        eq(announcementSubscriptions.workspaceId, affiliates.workspaceId),
        eq(announcementSubscriptions.userId, affiliates.userId),
      ),
    )
    .where(and(audience(scope), after ? gt(user.id, after) : undefined))
    .orderBy(asc(user.id))
    .limit(ANNOUNCEMENT_PAGE);
}
