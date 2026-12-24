import {
  type BillingNotice,
  type BillingStanding,
  formatMoney,
  type Money,
  noticesDue,
} from "@dop/core";
import {
  billingCharges,
  billingNotices,
  type Database,
  type Executor,
  organization,
  workspaceAdmins,
  workspaceBilling,
  workspaceStanding,
} from "@dop/db";
import type { Email } from "@dop/email";
import type { Logger } from "@dop/logger";
import { enqueueEmail, type JobQueue, transactionDb } from "@dop/queue";
import type { BillingConfig } from "@dop/stripe";
import { and, eq } from "drizzle-orm";

export type NoticeDeps = {
  db: Database;
  boss: JobQueue;
  /** The dashboard's origin, for links in emails. */
  webUrl: string;
  livemode: boolean;
  billing: BillingConfig | null;
  logger?: Logger;
};

type Template = Extract<Email["template"], { kind: "billing" }>;
type Details = Omit<Template, "kind" | "workspaceName" | "actionUrl">;

const NOTIFICATION_TTL_MS = 3 * 24 * 3600_000;
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const monthOf = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "8 January 2027". */
export const dayName = (date: Date) => dateFormat.format(date);

/** "2026-10" as "October 2026". */
export const monthName = (month: string) =>
  monthOf.format(new Date(`${month}-01T00:00:00Z`));

/**
 * Queues a billing email to each of the workspace's owners, with the data
 * that records it sent (pass the same transaction). The link is always
 * the dashboard's Billing page, never Stripe's.
 */
export async function emailOwners(
  tx: Executor,
  deps: Pick<NoticeDeps, "boss" | "webUrl">,
  input: {
    workspaceId: string;
    details: Details;
    /** The fee it announces, marked so once the email is delivered. */
    announces?: Email["announcesFee"];
    /** Dropped unsent after this long; three days unless set. */
    sendWithinMs?: number;
    now: Date;
  },
): Promise<void> {
  const [workspace] = await tx
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, input.workspaceId));
  if (!workspace) return;
  const actionUrl = new URL(
    `/workspaces/${input.workspaceId}/settings/billing`,
    deps.webUrl,
  ).href;
  for (const owner of await workspaceAdmins(tx, input.workspaceId, ["owner"])) {
    await enqueueEmail(
      deps.boss,
      {
        to: owner.email,
        expiresAt: new Date(
          input.now.getTime() + (input.sendWithinMs ?? NOTIFICATION_TTL_MS),
        ).toISOString(),
        ...(input.announces && { announcesFee: input.announces }),
        template: {
          kind: "billing",
          workspaceName: workspace.name,
          actionUrl,
          ...input.details,
        },
      },
      { db: transactionDb(tx) },
    );
  }
}

/** A monthly fee's receipt, once its card paid it. */
export const chargedDetails = (input: {
  month: string;
  fee: Money;
}): Details => ({
  notice: "charged",
  problem: null,
  amount: formatMoney(input.fee),
  month: monthName(input.month),
  locksOn: null,
  pausesOn: null,
});

function problemDetails(
  standing: BillingStanding,
  notice: BillingNotice,
): Details {
  const { fee } = standing;
  return {
    notice,
    problem: standing.problem,
    amount: fee ? formatMoney(fee.fee) : null,
    month: fee ? monthName(fee.month) : null,
    locksOn: standing.locksAt && dayName(standing.locksAt),
    pausesOn: standing.pausesAt && dayName(standing.pausesAt),
  };
}

/**
 * Records the notices now due for the workspace's problem and emails the
 * latest new one: if this job was down for days, the owner hears where
 * things stand, not every step they missed.
 */
async function noticeProblem(
  deps: NoticeDeps,
  input: { workspaceId: string; standing: BillingStanding; now: Date },
): Promise<boolean> {
  const { standing, now } = input;
  const due = noticesDue(standing, now);
  if (!standing.since || due.length === 0) return false;
  const since = standing.since;
  return await deps.db.transaction(async (tx) => {
    const added = await tx
      .insert(billingNotices)
      .values(
        due.map((notice) => ({
          workspaceId: input.workspaceId,
          livemode: deps.livemode,
          problemSince: since,
          notice,
          sentAt: now,
        })),
      )
      .onConflictDoNothing()
      .returning({ notice: billingNotices.notice });
    const latest = due.findLast((notice) =>
      added.some((row) => row.notice === notice),
    );
    if (!latest) return false;
    await emailOwners(tx, deps, {
      workspaceId: input.workspaceId,
      details: problemDetails(standing, latest),
      now,
    });
    return true;
  });
}

/** Tells the owner a problem they heard about is over, once. */
async function noticeResolved(
  deps: NoticeDeps,
  input: { workspaceId: string; now: Date },
): Promise<boolean> {
  return await deps.db.transaction(async (tx) => {
    const sent = await tx
      .select()
      .from(billingNotices)
      .where(
        and(
          eq(billingNotices.workspaceId, input.workspaceId),
          eq(billingNotices.livemode, deps.livemode),
        ),
      );
    const closed = new Set(
      sent
        .filter(({ notice }) => notice === "resolved")
        .map(({ problemSince }) => problemSince.getTime()),
    );
    const open = [
      ...new Set(
        sent
          .map(({ problemSince }) => problemSince.getTime())
          .filter((since) => !closed.has(since)),
      ),
    ];
    if (open.length === 0) return false;
    const added = await tx
      .insert(billingNotices)
      .values(
        open.map((since) => ({
          workspaceId: input.workspaceId,
          livemode: deps.livemode,
          problemSince: new Date(since),
          notice: "resolved" as const,
          sentAt: input.now,
        })),
      )
      .onConflictDoNothing()
      .returning({ notice: billingNotices.notice });
    if (added.length === 0) return false;
    await emailOwners(tx, deps, {
      workspaceId: input.workspaceId,
      details: {
        notice: "resolved",
        problem: null,
        amount: null,
        month: null,
        locksOn: null,
        pausesOn: null,
      },
      now: input.now,
    });
    return true;
  });
}

/**
 * Hourly: emails each workspace's owners as a payment problem nears
 * locking (day 7) and pausing (day 14), and once it's over. Each email goes
 * once (billing_notices). One workspace failing doesn't hold up the rest.
 */
export async function sendBillingNotices(
  deps: NoticeDeps,
  now: Date,
): Promise<{ sent: number }> {
  // A workspace that never added a card has no billing row, only its fee.
  const rows = await deps.db
    .select({ workspaceId: workspaceBilling.workspaceId })
    .from(workspaceBilling)
    .where(eq(workspaceBilling.livemode, deps.livemode))
    .union(
      deps.db
        .select({ workspaceId: billingCharges.workspaceId })
        .from(billingCharges)
        .where(eq(billingCharges.livemode, deps.livemode)),
    );
  let sent = 0;
  for (const { workspaceId } of rows) {
    try {
      const standing = await workspaceStanding(deps.db, {
        workspaceId,
        livemode: deps.livemode,
        now,
        defaults: deps.billing,
      });
      const emailed = standing
        ? await noticeProblem(deps, { workspaceId, standing, now })
        : await noticeResolved(deps, { workspaceId, now });
      if (emailed) sent += 1;
    } catch (error) {
      deps.logger?.error(
        { err: error, workspaceId },
        "billing notice failed; tried again on the next run",
      );
    }
  }
  return { sent };
}
