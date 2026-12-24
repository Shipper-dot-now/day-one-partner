import { and, eq, inArray, sql } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { visiblePayoutDetails } from "./company-payout-details.ts";
import { affiliates } from "./schema/affiliates.ts";
import { user } from "./schema/auth.ts";

/**
 * Of these people, those whose payout account (PayPal or Wise, by its
 * email) another affiliate of the workspace is also paid to, and the name
 * of one such affiliate. Two accounts paid to one place are usually one
 * person, as when someone signs up twice to refer themselves. Compares only
 * details this company may see, so the answer can't give away others.
 */
export async function sharedPayoutAccounts(
  db: Executor,
  input: { workspaceId: string; userIds: string[] },
): Promise<Map<string, string>> {
  if (input.userIds.length === 0) return new Map();
  const visible = visiblePayoutDetails(db, input.workspaceId);
  const sameAccount = sql<string>`lower(${visible.email})`;
  const mine = await db
    .select({
      userId: visible.userId,
      method: visible.method,
      account: sameAccount,
    })
    .from(visible)
    .where(inArray(visible.userId, input.userIds));
  if (mine.length === 0) return new Map();
  const others = await db
    .selectDistinct({
      userId: visible.userId,
      name: user.name,
      method: visible.method,
      account: sameAccount,
    })
    .from(visible)
    .innerJoin(affiliates, eq(affiliates.userId, visible.userId))
    .innerJoin(user, eq(user.id, visible.userId))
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
