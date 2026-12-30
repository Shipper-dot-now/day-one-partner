import { formatAmounts, money } from "@dop/core";
import {
  isReady,
  ledgerEntries,
  organization,
  payables,
  payoutReminders,
  workspaceAdmins,
} from "@dop/db";
import { enqueueEmail, transactionDb } from "@dop/queue";
import { eq, lt, sql } from "drizzle-orm";
import type { NotificationDeps } from "./commission-emails.ts";

/** A company hears about waiting payouts at most this often. */
const REMIND_EVERY_MS = 7 * 24 * 3600_000;
const NOTIFICATION_TTL_MS = 3 * 24 * 3600_000;

/**
 * Reminds each workspace's owners and admins when promoters are ready to be
 * paid (owed money, with payout details, nothing already open), at most
 * once a week. The reminder is recorded in the same transaction that queues
 * the emails.
 */
export async function sendPayoutReminders(
  deps: NotificationDeps,
  now: Date,
): Promise<{ reminded: number }> {
  const workspaces = await deps.db
    .selectDistinct({ id: ledgerEntries.workspaceId })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.livemode, deps.livemode));
  let reminded = 0;
  for (const { id } of workspaces) {
    // One workspace's failure waits for the next run, without the others.
    const sent = await remind(deps, id, now).catch((error: unknown) => {
      deps.logger?.error(
        { err: error, workspaceId: id },
        "payout reminder failed; tried again on the next run",
      );
      return false;
    });
    if (sent) reminded += 1;
  }
  return { reminded };
}

function remind(
  deps: NotificationDeps,
  workspaceId: string,
  now: Date,
): Promise<boolean> {
  return deps.db.transaction(async (tx) => {
    const scope = {
      workspaceId,
      livemode: deps.livemode,
      now,
      managedCurrencies: deps.managedPayouts?.terms.currencies ?? [],
    };
    const ready = (await payables(tx, scope)).filter(isReady);
    if (ready.length === 0) return false;

    // Claim this week's reminder: inserts the first one, or moves an old
    // one forward; a reminder sent in the last week matches nothing.
    const claimed = await tx
      .insert(payoutReminders)
      .values({ workspaceId, livemode: deps.livemode, sentAt: now })
      .onConflictDoUpdate({
        target: [payoutReminders.workspaceId, payoutReminders.livemode],
        set: { sentAt: now },
        setWhere: lt(
          payoutReminders.sentAt,
          sql`${new Date(now.getTime() - REMIND_EVERY_MS).toISOString()}::timestamptz`,
        ),
      })
      .returning({ sentAt: payoutReminders.sentAt });
    if (claimed.length === 0) return false;

    const [workspace] = await tx
      .select({ name: organization.name })
      .from(organization)
      .where(eq(organization.id, workspaceId));
    if (!workspace) return false;
    const totals = new Map<string, bigint>();
    for (const { balance } of ready) {
      totals.set(
        balance.currency,
        (totals.get(balance.currency) ?? 0n) + balance.due,
      );
    }
    const amount = formatAmounts(
      [...totals]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, due]) => money(due, currency)),
    );
    const promoters = new Set(ready.map((p) => p.affiliate.userId)).size;
    for (const admin of await workspaceAdmins(tx, workspaceId)) {
      await enqueueEmail(
        deps.boss,
        {
          to: admin.email,
          expiresAt: new Date(
            now.getTime() + NOTIFICATION_TTL_MS,
          ).toISOString(),
          template: {
            kind: "payouts-due",
            workspaceName: workspace.name,
            promoters,
            amount,
            actionUrl: new URL(
              `/workspaces/${workspaceId}/payouts`,
              deps.webUrl,
            ).href,
          },
        },
        { db: transactionDb(tx) },
      );
    }
    return true;
  });
}
