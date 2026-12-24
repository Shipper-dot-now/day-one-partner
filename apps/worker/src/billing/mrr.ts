import {
  type BillingMonth,
  type BillingTerms,
  billingMonth,
  freeStartEnds,
  freeStartOver,
  isOverLimit,
  money,
  monthBounds,
  previousMonth,
} from "@dop/core";
import {
  affiliateRevenue,
  billingStarts,
  billingUsage,
  type Executor,
  keepsEarlierTerms,
  stripeConnections,
} from "@dop/db";
import {
  readMrr,
  StripeConnectionInactiveError,
  stripeErrorKind,
} from "@dop/stripe";
import { and, eq, inArray } from "drizzle-orm";
import {
  type BillingDeps,
  billsOnMrr,
  saveUsage,
  usageOf,
} from "./usage-store.ts";

/** Payments ask for a recount all day; MRR is read at most this often. */
const REREAD_AFTER_MS = 60 * 60 * 1000;
/** How long after a month ends it can still be closed, if Stripe was down. */
const CLOSE_UNTIL_DAY = 3;

type Scope = { workspaceId: string; livemode: boolean };

/** The connection can't be used: there's nothing to read, or to retry. */
const lostAccess = (error: unknown) =>
  error instanceof StripeConnectionInactiveError ||
  ["authentication", "permission"].includes(stripeErrorKind(error));

/**
 * When the workspace's MRR was last read, for this month and the last: what
 * decides whether to read it again, and whether last month still has to be
 * closed. A month we never read isn't closed later: the company wasn't
 * billed on MRR then.
 */
async function readings(db: Executor, input: Scope & { now: Date }) {
  const month = billingMonth(input.now);
  const last = previousMonth(month);
  const rows = await db
    .select()
    .from(billingUsage)
    .where(
      and(
        eq(billingUsage.workspaceId, input.workspaceId),
        eq(billingUsage.livemode, input.livemode),
        eq(billingUsage.basis, "mrr"),
        inArray(billingUsage.month, [last, month]),
      ),
    );
  const closedAt = monthBounds(month).start;
  const readFor = (wanted: BillingMonth) =>
    rows.find((row) => row.month === wanted)?.computedAt;
  const lastRead = readFor(last);
  const thisRead = readFor(month);
  return {
    month,
    last,
    closedAt,
    closing:
      lastRead !== undefined &&
      lastRead < closedAt &&
      input.now.getUTCDate() <= CLOSE_UNTIL_DAY,
    fresh:
      thisRead !== undefined &&
      input.now.getTime() - thisRead.getTime() < REREAD_AFTER_MS,
  };
}

/**
 * Reads the company's MRR from its Stripe and keeps it for this month, for
 * the Billing page. The first reading after a month ends also closes that
 * month, which decides whether the one after is charged. The first ever
 * starts the workspace's free start. Nothing happens unless the terms go
 * by MRR. A failure is logged and left for the next reading: a month that
 * can't be closed is free.
 */
export async function recordMrr(
  deps: BillingDeps,
  input: { workspaceId: string; now: Date },
): Promise<void> {
  const { now } = input;
  if (!deps.stripeFor || !(await billsOnMrr(deps, now))) return;
  const scope = { workspaceId: input.workspaceId, livemode: deps.livemode };
  const due = await readings(deps.db, { ...scope, now });
  if (due.fresh && !due.closing) return;
  const [connection] = await deps.db
    .select({ id: stripeConnections.id })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.workspaceId, scope.workspaceId),
        eq(stripeConnections.livemode, scope.livemode),
        eq(stripeConnections.status, "active"),
      ),
    );
  if (!connection) return;
  try {
    const stripe = await deps.stripeFor(connection.id);
    const mrr = await readMrr(stripe, { closedAt: due.closedAt, now });
    await deps.db.transaction(async (tx) => {
      const save = (month: BillingMonth, reading: typeof mrr.current) =>
        saveUsage(tx, {
          ...scope,
          month,
          basis: "mrr",
          usage: usageOf(reading),
          now,
        });
      if (due.closing) await save(due.last, mrr.closing);
      await save(due.month, mrr.current);
      await tx
        .insert(billingStarts)
        .values({
          ...scope,
          startedAt: now,
          mrr: mrr.current.get("USD") ?? 0n,
        })
        .onConflictDoNothing();
    });
  } catch (error) {
    if (lostAccess(error)) return;
    deps.logger?.error(
      { err: error, workspaceId: scope.workspaceId },
      "reading MRR failed; tried again on the next run",
    );
  }
}

/** The MRR the month closed at, in cents; null if it wasn't read after. */
async function closedMrr(
  db: Executor,
  input: Scope & { month: BillingMonth },
): Promise<bigint | null> {
  const [row] = await db
    .select()
    .from(billingUsage)
    .where(
      and(
        eq(billingUsage.workspaceId, input.workspaceId),
        eq(billingUsage.livemode, input.livemode),
        eq(billingUsage.month, input.month),
        eq(billingUsage.basis, "mrr"),
      ),
    );
  return row && row.computedAt >= monthBounds(input.month).end
    ? row.amount
    : null;
}

/** Whether the workspace's free start was over before the month began. */
async function startedBefore(
  db: Executor,
  input: Scope & { month: BillingMonth; terms: BillingTerms },
): Promise<boolean> {
  const [start] = await db
    .select()
    .from(billingStarts)
    .where(
      and(
        eq(billingStarts.workspaceId, input.workspaceId),
        eq(billingStarts.livemode, input.livemode),
      ),
    );
  if (!start) return false;
  const { startedAt } = start;
  const at = monthBounds(input.month).start;
  if (startedAt >= at) return false;
  let revenue = 0n;
  // Past the 30 days its sales don't matter, so they aren't added up.
  if (at < freeStartEnds(startedAt)) {
    for (
      let month = previousMonth(input.month);
      month >= billingMonth(startedAt);
      month = previousMonth(month)
    ) {
      const sales = await affiliateRevenue(db, {
        ...input,
        month,
        since: startedAt,
      });
      revenue += sales.get("USD") ?? 0n;
    }
  }
  return freeStartOver({
    startedAt,
    affiliateRevenue: money(revenue, "USD"),
    freeUpTo: input.terms.plan.freeUpTo,
    at,
  });
}

/**
 * The MRR a month is charged for, or null while it's free. A month is
 * charged when the one before closed over the limit, so billing starts the
 * month after and stops the month after MRR drops back under. It's still
 * free if it began during the workspace's free start. A workspace from
 * before MRR billing (earlier_workspaces) also has to bring in more than
 * the limit through affiliates in the month itself, as it was promised.
 */
export async function chargeableMrr(
  deps: Pick<BillingDeps, "db" | "livemode">,
  input: { workspaceId: string; month: BillingMonth; terms: BillingTerms },
): Promise<bigint | null> {
  const { db, livemode } = deps;
  const { workspaceId, month, terms } = input;
  const mrr = await closedMrr(db, {
    workspaceId,
    livemode,
    month: previousMonth(month),
  });
  const over = (amount: bigint) =>
    isOverLimit(terms.plan, money(amount, "USD"));
  if (mrr === null || !over(mrr)) return null;
  if (!(await startedBefore(db, { ...input, livemode }))) return null;
  if (await keepsEarlierTerms(db, workspaceId)) {
    const sales = await affiliateRevenue(db, { workspaceId, livemode, month });
    if (!over(sales.get("USD") ?? 0n)) return null;
  }
  return mrr;
}
