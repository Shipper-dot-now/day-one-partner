import { type BillingMonth, billingMonth } from "@dop/core";
import {
  type Database,
  type ProviderEvent,
  providerConnections,
  providerEvents,
  stripeConnections,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { IsPaused } from "../stripe-events/hold.ts";
import type { ProcessOutcome } from "../stripe-events/process.ts";
import {
  customerOfEvent,
  intentOfEvent,
  stripeEventScope,
} from "../stripe-events/references.ts";
import { providerRevenueTime, TAKE_BACKS } from "./provider-revenue.ts";
import { stripeRevenueTime, TAKEN_BACK } from "./total-revenue.ts";

/** Held events credited per workspace per run; the next run carries on. */
const PER_RUN = 200;

export type ResumeDeps = {
  db: Database;
  logger?: Logger;
  livemode?: boolean;
  paused: IsPaused;
  /** Processes one stored Stripe event, as its own job would. */
  process: (eventId: string) => Promise<ProcessOutcome>;
  /** Checks a workspace's monthly fees, back to a month. */
  collectFees: (
    workspaceId: string,
    from: BillingMonth,
  ) => Promise<{ failed: number } | undefined>;
};

type HeldAccount = {
  provider: ProviderEvent["provider"];
  accountId: string;
  livemode: boolean;
  workspaceId: string;
};

const pending = and(
  isNotNull(providerEvents.heldAt),
  isNull(providerEvents.processedAt),
);
const heldEvents = or(pending, isNotNull(providerEvents.resumeAttemptedAt));

function accountScope(account: HeldAccount) {
  if (account.provider === "stripe")
    return stripeEventScope({
      ...account,
      stripeAccountId: account.accountId,
      includeUnassigned: true,
    });
  return and(
    eq(providerEvents.provider, account.provider),
    eq(providerEvents.providerAccountId, account.accountId),
    eq(providerEvents.livemode, account.livemode),
    eq(providerEvents.workspaceId, account.workspaceId),
  );
}

// Stripe customer events name the customer as the object itself. Guests
// share ordering only with events for the same payment.
const subject = sql<string>`coalesce(
  case when ${providerEvents.type} in ('customer.created', 'customer.updated')
    then ${providerEvents.payload}->'data'->'object'->>'id' end,
  ${customerOfEvent}, ${providerEvents.payload}->'data'->>'customer_id',
  ${intentOfEvent}, ${providerEvents.id}::text)`;

async function replayBatch(deps: ResumeDeps, account: HeldAccount) {
  // Rotate the whole failed customer's queue behind other waiting work.
  // Never let a later event for that customer pass the failed one.
  const attempted = sql`max(${providerEvents.resumeAttemptedAt}) over (partition by ${subject})`;
  const priority = sql`coalesce(${attempted}, ${providerEvents.receivedAt})`;
  const batch = await deps.db
    .select({ id: providerEvents.id, subject, attempted })
    .from(providerEvents)
    .where(and(accountScope(account), pending))
    .orderBy(priority, asc(providerEvents.receivedAt), asc(providerEvents.id))
    .limit(PER_RUN + 1);
  const blocked = new Set<string>();
  for (const row of batch.slice(0, PER_RUN)) {
    if (blocked.has(row.subject)) continue;
    try {
      if ((await deps.process(row.id)) === "held") return false;
    } catch (error) {
      blocked.add(row.subject);
      await deps.db
        .update(providerEvents)
        .set({ resumeAttemptedAt: sql`clock_timestamp()` })
        .where(and(eq(providerEvents.id, row.id), pending));
      deps.logger?.error(
        { err: error, eventId: row.id, workspaceId: account.workspaceId },
        "held event failed, retrying this customer on the next run",
      );
    }
  }
  // An untouched batch may still contain refunds. Keep the oldest
  // completed month until those events have had a turn as well.
  const next = batch[PER_RUN];
  return !next || next.attempted !== null;
}

/** A crash or failed fee check must not lose a completed batch's oldest month. */
async function checkMonths(deps: ResumeDeps, accounts: HeldAccount[]) {
  const account = accounts[0];
  if (!account) return;
  const completed = await deps.db
    .select()
    .from(providerEvents)
    .where(
      and(
        or(...accounts.map(accountScope)),
        isNotNull(providerEvents.processedAt),
        isNotNull(providerEvents.resumeAttemptedAt),
      ),
    )
    .orderBy(asc(providerEvents.receivedAt), asc(providerEvents.id))
    .limit(PER_RUN);
  const first = completed[0];
  if (!first) return;
  let from = first.receivedAt;
  for (const event of completed) {
    const paidAt =
      event.provider === "stripe"
        ? stripeRevenueTime(event.type, event.payload)
        : providerRevenueTime(event);
    if (paidAt && paidAt < from) from = paidAt;
  }
  const tally = await deps.collectFees(account.workspaceId, billingMonth(from));
  if (tally?.failed) return;
  await deps.db
    .update(providerEvents)
    .set({ resumeAttemptedAt: null })
    .where(
      inArray(
        providerEvents.id,
        completed.map((event) => event.id),
      ),
    );
}

async function heldAccounts(
  db: Database,
  workspaceId?: string,
  livemode?: boolean,
) {
  const rows = [
    ...(await heldStripeAccounts(db, workspaceId)),
    ...(await heldProviderAccounts(db, workspaceId)),
  ];
  return rows.flatMap(({ accountId, ...row }) =>
    accountId && (livemode === undefined || row.livemode === livemode)
      ? [{ ...row, accountId }]
      : [],
  );
}

/** Revenue claims are final. A held refund or dispute can still reduce
 * usage, including when a recount runs between batches or providers. */
export async function requireProcessedAdjustments(
  db: Database,
  scope: { workspaceId: string; livemode: boolean },
) {
  const accounts = await heldAccounts(db, scope.workspaceId, scope.livemode);
  if (!accounts.length) return;
  const [waiting] = await db
    .select({ id: providerEvents.id })
    .from(providerEvents)
    .where(
      and(
        pending,
        or(...accounts.map(accountScope)),
        inArray(providerEvents.type, [...TAKEN_BACK, ...TAKE_BACKS]),
      ),
    )
    .limit(1);
  if (waiting)
    throw new Error("Revenue check waiting for held refunds or disputes");
}

/** Finish a pass across all of a workspace's providers before measuring
 * its combined revenue. Failed customers wait for their own retry. */
async function resumeWorkspace(deps: ResumeDeps, accounts: HeldAccount[]) {
  let ready = true;
  for (const account of accounts)
    if (!(await replayBatch(deps, account))) ready = false;
  if (!ready) return false;
  await checkMonths(deps, accounts);
  const remaining = await deps.db
    .select({ id: providerEvents.id })
    .from(providerEvents)
    .where(and(or(...accounts.map(accountScope)), heldEvents))
    .limit(1);
  return remaining.length === 0;
}

/** One workspace, queued with the payment that unlocked it, or all of them in the daily safety net. */
export async function resumeHeldEvents(
  deps: ResumeDeps,
  input: { now: Date; workspaceId?: string | undefined },
): Promise<{ resumed: number }> {
  const accounts = await heldAccounts(
    deps.db,
    input.workspaceId,
    deps.livemode,
  );
  const groups = Map.groupBy(accounts, (a) => `${a.workspaceId}:${a.livemode}`);
  let resumed = 0;
  for (const group of groups.values()) {
    const workspaceId = group[0]?.workspaceId;
    if (!workspaceId) continue;
    try {
      if (await deps.paused(workspaceId, input.now)) continue;
      if (await resumeWorkspace(deps, group)) resumed += 1;
    } catch (error) {
      deps.logger?.error(
        { err: error, workspaceId },
        "crediting held sales failed; tried again on the next run",
      );
    }
  }
  return { resumed };
}

/** Stripe accounts with held events, and the workspaces they're active in. */
function heldStripeAccounts(db: Database, workspaceId: string | undefined) {
  return db
    .selectDistinct({
      provider: providerEvents.provider,
      accountId: providerEvents.providerAccountId,
      livemode: providerEvents.livemode,
      workspaceId: stripeConnections.workspaceId,
    })
    .from(providerEvents)
    .innerJoin(
      stripeConnections,
      and(
        eq(stripeConnections.stripeAccountId, providerEvents.providerAccountId),
        eq(stripeConnections.livemode, providerEvents.livemode),
        eq(stripeConnections.status, "active"),
      ),
    )
    .where(
      and(
        eq(providerEvents.provider, "stripe"),
        or(
          isNull(providerEvents.workspaceId),
          eq(providerEvents.workspaceId, stripeConnections.workspaceId),
        ),
        heldEvents,
        workspaceId
          ? eq(stripeConnections.workspaceId, workspaceId)
          : undefined,
      ),
    );
}

/** The same for Paddle and Polar accounts. */
function heldProviderAccounts(db: Database, workspaceId: string | undefined) {
  return db
    .selectDistinct({
      provider: providerEvents.provider,
      accountId: providerEvents.providerAccountId,
      livemode: providerEvents.livemode,
      workspaceId: providerConnections.workspaceId,
    })
    .from(providerEvents)
    .innerJoin(
      providerConnections,
      and(
        // The workspace that received the events (see eventOwner).
        eq(providerConnections.workspaceId, providerEvents.workspaceId),
        eq(providerConnections.provider, providerEvents.provider),
        eq(providerConnections.accountId, providerEvents.providerAccountId),
        eq(providerConnections.livemode, providerEvents.livemode),
        eq(providerConnections.status, "active"),
      ),
    )
    .where(
      and(
        heldEvents,
        workspaceId
          ? eq(providerConnections.workspaceId, workspaceId)
          : undefined,
      ),
    );
}
