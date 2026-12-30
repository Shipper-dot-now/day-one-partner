import { formatAmounts, money } from "@dop/core";
import {
  affiliates,
  commissions,
  companyEmails,
  type Database,
  programs,
  user,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import { enqueueEmail, type JobQueue, transactionDb } from "@dop/queue";
import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";

export type NotificationDeps = {
  db: Database;
  boss: JobQueue;
  /** The dashboard's origin, for links in emails. */
  webUrl: string;
  livemode: boolean;
  /** Where a failure for one promoter or workspace is reported. */
  logger?: Logger;
  /** Managed payouts, so promoters paid through them count as ready. */
  managedPayouts?: { terms: { currencies: readonly string[] } } | null;
};

/**
 * Sales paid longer ago than this don't get an email: a backfill of old
 * invoices shouldn't tell promoters about last year. A held commission
 * approved recently still does.
 */
const RECENT_MS = 7 * 24 * 3600_000;
const NOTIFICATION_TTL_MS = 3 * 24 * 3600_000;
const BATCH = 1_000;

type Candidate = {
  id: string;
  workspaceId: string;
  affiliateId: string;
  name: string;
  email: string;
  programName: string;
  /** Off while the company tries an import out (programs.commissionEmails). */
  commissionEmails: boolean;
};

/**
 * Tells promoters about commissions they've earned since the last run, one
 * email per promoter and program however many sales it covers. Held ones
 * wait until the company approves them. Each commission is marked in the
 * same transaction that queues its email, so none is announced twice. A
 * program with emails off has its commissions marked without an email, so
 * turning emails back on doesn't announce them late.
 */
export async function sendCommissionEmails(
  deps: NotificationDeps,
  now: Date,
): Promise<{ emails: number; commissions: number }> {
  const since = new Date(now.getTime() - RECENT_MS);
  const candidates = await deps.db
    .select({
      id: commissions.id,
      workspaceId: commissions.workspaceId,
      affiliateId: commissions.affiliateId,
      name: user.name,
      email: user.email,
      programName: programs.name,
      commissionEmails: programs.commissionEmails,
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
        or(gt(commissions.paidAt, since), gt(commissions.reviewedAt, since)),
      ),
    )
    .orderBy(commissions.paidAt)
    .limit(BATCH);

  const groups = new Map<string, Candidate[]>();
  for (const row of candidates) {
    groups.set(row.affiliateId, [...(groups.get(row.affiliateId) ?? []), row]);
  }
  let emails = 0;
  let announced = 0;
  for (const group of groups.values()) {
    // One promoter's failure waits for the next run, without the others.
    const sent = await announce(deps, group, now).catch((error: unknown) => {
      deps.logger?.error(
        { err: error, affiliateId: group[0]?.affiliateId },
        "commission email failed; tried again on the next run",
      );
      return 0;
    });
    if (sent > 0 && group[0]?.commissionEmails) {
      emails += 1;
      announced += sent;
    }
  }
  return { emails, commissions: announced };
}

/**
 * Claims the group's commissions and queues one email for them, unless
 * their program's emails are off.
 */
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
    if (claimed.length === 0 || !first.commissionEmails) return claimed.length;
    const company = await companyEmails(tx, {
      workspaceId: first.workspaceId,
      webUrl: deps.webUrl,
    });
    await enqueueEmail(
      deps.boss,
      {
        to: first.email,
        sender: company.sender,
        expiresAt: new Date(now.getTime() + NOTIFICATION_TTL_MS).toISOString(),
        template: {
          kind: "commission-earned",
          name: first.name,
          programName: first.programName,
          amount: formatAmounts(totalsOf(claimed)),
          sales: claimed.length,
          actionUrl: company.portalUrl,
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
