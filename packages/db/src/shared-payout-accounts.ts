import { and, eq, inArray, sql } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { affiliates } from "./schema/affiliates.ts";
import { user } from "./schema/auth.ts";
import { payoutProfiles } from "./schema/payouts.ts";

const sameAccount = sql`lower(${payoutProfiles.email})`;

/**
 * Of these people, those whose payout account (PayPal or Wise, by its
 * email) another affiliate of the workspace is also paid to, and the name
 * of one such affiliate. Two accounts paid to one place are usually one
 * person, as when someone signs up twice to refer themselves.
 */
export async function sharedPayoutAccounts(
  db: Executor,
  input: { workspaceId: string; userIds: string[] },
): Promise<Map<string, string>> {
  if (input.userIds.length === 0) return new Map();
  const mine = await db
    .select({
      userId: payoutProfiles.userId,
      method: payoutProfiles.method,
      account: sql<string>`${sameAccount}`,
    })
    .from(payoutProfiles)
    .where(inArray(payoutProfiles.userId, input.userIds));
  if (mine.length === 0) return new Map();
  const others = await db
    .selectDistinct({
      userId: payoutProfiles.userId,
      name: user.name,
      method: payoutProfiles.method,
      account: sql<string>`${sameAccount}`,
    })
    .from(payoutProfiles)
    .innerJoin(affiliates, eq(affiliates.userId, payoutProfiles.userId))
    .innerJoin(user, eq(user.id, payoutProfiles.userId))
    .where(
      and(
        eq(affiliates.workspaceId, input.workspaceId),
        inArray(
          sameAccount,
          mine.map((row) => row.account),
        ),
      ),
    );
  const shared = new Map<string, string>();
  for (const row of mine) {
    const other = others.find(
      (candidate) =>
        candidate.userId !== row.userId &&
        candidate.method === row.method &&
        candidate.account === row.account,
    );
    if (other) shared.set(row.userId, other.name);
  }
  return shared;
}
