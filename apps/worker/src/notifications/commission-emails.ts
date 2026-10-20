import { formatAmounts, money } from "@dop/core";
import {
  affiliates,
  commissions,
  type Database,
  programs,
  user,
} from "@dop/db";
import { enqueueEmail, type PgBoss, transactionDb } from "@dop/queue";
import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";

export type NotificationDeps = {
  db: Database;
  boss: PgBoss;
  /** The dashboard's origin, for links in emails. */
  webUrl: string;
  livemode: boolean;
};

/** Older commissions (backfills, long-held reviews) don't get an email. */
const RECENT_MS = 7 * 24 * 3600_000;
const NOTIFICATION_TTL_MS = 3 * 24 * 3600_000;
const BATCH = 1_000;

type Candidate = {
  id: string;
  affiliateId: string;
  name: string;
  email: string;
  programName: string;
};

/**
 * Tells promoters about commissions they've earned since the last run, one
 * email per promoter and program however many sales it covers. Held ones
 * wait until the company approves them. Each commission is marked in the
 * same transaction that queues its email, so none is announced twice.
 */
export async function sendCommissionEmails(
  deps: NotificationDeps,
  now: Date,
): Promise<{ emails: number; commissions: number }> {
  const since = new Date(now.getTime() - RECENT_MS);
  const candidates = await deps.db
    .select({
      id: commissions.id,
      affiliateId: commissions.affiliateId,
      name: user.name,
      email: user.email,
      programName: programs.name,
    })
    .from(commissions)
    .innerJoin(affiliates, eq(affiliates.id, commissions.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .innerJoin(programs, eq(programs.id, commissions.programId))
    .where(
      and(
        isNull(commissions.earnedNotifiedAt),
        eq(commissions.livemode, deps.livemode),
        eq(commissions.review, "clear"),
        or(gt(commissions.createdAt, since), gt(commissions.reviewedAt, since)),
      ),
    )
    .orderBy(commissions.createdAt)
    .limit(BATCH);

  const groups = new Map<string, Candidate[]>();
  for (const row of candidates) {
    groups.set(row.affiliateId, [...(groups.get(row.affiliateId) ?? []), row]);
  }
  let emails = 0;
  let announced = 0;
  for (const group of groups.values()) {
    const sent = await announce(deps, group, now);
    if (sent > 0) {
      emails += 1;
      announced += sent;
    }
  }
  return { emails, commissions: announced };
}

/** Claims the group's commissions and queues one email for them. */
function announce(
  deps: NotificationDeps,
  group: Candidate[],
  now: Date,
): Promise<number> {
  const [first] = group;
  if (!first) return Promise.resolve(0);
  return deps.db.transaction(async (tx) => {
    const claimed = await tx
      .update(commissions)
      .set({ earnedNotifiedAt: now })
      .where(
        and(
          inArray(
            commissions.id,
            group.map((row) => row.id),
          ),
          isNull(commissions.earnedNotifiedAt),
        ),
      )
      .returning({
        amount: commissions.amount,
        currency: commissions.currency,
      });
    if (claimed.length === 0) return 0;
    await enqueueEmail(
      deps.boss,
      {
        to: first.email,
        expiresAt: new Date(now.getTime() + NOTIFICATION_TTL_MS).toISOString(),
        template: {
          kind: "commission-earned",
          name: first.name,
          programName: first.programName,
          amount: formatAmounts(totalsOf(claimed)),
          sales: claimed.length,
          actionUrl: new URL("/portal", deps.webUrl).href,
        },
      },
      { db: transactionDb(tx) },
    );
    return claimed.length;
  });
}

function totalsOf(rows: { amount: bigint; currency: string }[]) {
  const totals = new Map<string, bigint>();
  for (const row of rows) {
    totals.set(row.currency, (totals.get(row.currency) ?? 0n) + row.amount);
  }
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => money(amount, currency));
}
