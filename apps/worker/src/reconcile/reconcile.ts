import {
  type Database,
  type ReconciliationRun,
  reconciliationRuns,
  stripeConnections,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import type { JobQueue } from "@dop/queue";
import type { Stripe } from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import { checkBillingToolPayments } from "./billing-tool-payments.ts";
import {
  checkDisputes,
  checkInvoices,
  checkRefunds,
  recoverRecentEvents,
} from "./checks.ts";
import { attempt, type Tally } from "./tally.ts";

export type ReconcileDeps = {
  db: Database;
  boss: JobQueue;
  logger: Logger;
  hashIp: (ip: string) => string;
  /** A Stripe client acting on the connection's account. */
  stripeFor: (connectionId: string) => Promise<Stripe>;
  now?: (() => Date) | undefined;
  /**
   * Whether a workspace's tracking is paused for not paying: it isn't
   * reconciled then, or the check would credit the sales being held.
   */
  paused?: ((workspaceId: string, at: Date) => Promise<boolean>) | undefined;
};

const DAY_SECONDS = 24 * 60 * 60;
/** Longer than the default hold period, so late refunds land before payout. */
const COMPARE_DAYS = 35;
/** Missed events are recovered from the last few days; Stripe keeps 30. */
const EVENT_DAYS = 3;

/**
 * The daily check that our numbers match Stripe's, for one connection:
 * recovers missed events, then compares referred customers' paid invoices,
 * refunds and disputes with the ledger, filling anything missing through
 * the same code that handles events, so a fix is exactly what the event
 * would have done. The run is recorded either way.
 */
export async function reconcileConnection(
  deps: ReconcileDeps,
  connectionId: string,
): Promise<ReconciliationRun | null> {
  const { db, now = () => new Date() } = deps;
  const [connection] = await db
    .select()
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.id, connectionId),
        eq(stripeConnections.status, "active"),
      ),
    );
  if (!connection) return null;
  if (deps.paused && (await deps.paused(connection.workspaceId, now()))) {
    return null;
  }

  const startedAt = now();
  const nowSeconds = Math.floor(startedAt.getTime() / 1000);
  const tally: Tally = { checked: {}, fixed: {} };
  const record = (values: Partial<typeof reconciliationRuns.$inferInsert>) =>
    db
      .insert(reconciliationRuns)
      .values({
        workspaceId: connection.workspaceId,
        livemode: connection.livemode,
        status: "matched",
        startedAt,
        finishedAt: now(),
        checked: tally.checked,
        fixed: tally.fixed,
        ...values,
      })
      .returning();
  try {
    const scope = {
      db,
      boss: deps.boss,
      stripe: await deps.stripeFor(connectionId),
      workspaceId: connection.workspaceId,
      livemode: connection.livemode,
      stripeAccountId: connection.stripeAccountId,
      hashIp: deps.hashIp,
      since: nowSeconds - COMPARE_DAYS * DAY_SECONDS,
      eventsSince: nowSeconds - EVENT_DAYS * DAY_SECONDS,
    };
    for (const check of [
      recoverRecentEvents,
      checkInvoices,
      checkBillingToolPayments,
      checkRefunds,
      checkDisputes,
    ])
      await attempt(tally, () => check(scope, tally));
    if (tally.failure) throw tally.failure;
    const fixedAnything = Object.keys(tally.fixed).length > 0;
    const [run] = await record({ status: fixedAnything ? "fixed" : "matched" });
    if (fixedAnything) {
      deps.logger.warn(
        { connectionId, fixed: tally.fixed },
        "reconciliation filled gaps",
      );
    }
    return run ?? null;
  } catch (error) {
    deps.logger.error({ err: error, connectionId }, "reconciliation failed");
    const message = error instanceof Error ? error.message : String(error);
    const [run] = await record({ status: "failed", error: message });
    return run ?? null;
  }
}

/** Every active connection, both methods, due for the daily check. */
export async function connectionsToReconcile(db: Database): Promise<string[]> {
  const rows = await db
    .select({ id: stripeConnections.id })
    .from(stripeConnections)
    .where(eq(stripeConnections.status, "active"));
  return rows.map((row) => row.id);
}
