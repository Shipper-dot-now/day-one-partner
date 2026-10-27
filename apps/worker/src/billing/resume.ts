import { type BillingMonth, billingMonth } from "@dop/core";
import { type Database, providerEvents, stripeConnections } from "@dop/db";
import type { Logger } from "@dop/logger";
import { and, asc, eq, isNotNull, isNull, min } from "drizzle-orm";
import type { IsPaused } from "../stripe-events/hold.ts";
import type { ProcessOutcome } from "../stripe-events/process.ts";

/** Held events credited per workspace per run; the next run carries on. */
const PER_RUN = 200;

export type ResumeDeps = {
  db: Database;
  logger?: Logger;
  paused: IsPaused;
  /** Processes one stored Stripe event, as its own job would. */
  process: (eventId: string) => Promise<ProcessOutcome>;
  /** Checks a workspace's monthly fees, back to a month. */
  collectFees: (workspaceId: string, from: BillingMonth) => Promise<unknown>;
};

const held = (accountId: string, livemode: boolean) =>
  and(
    eq(providerEvents.provider, "stripe"),
    eq(providerEvents.providerAccountId, accountId),
    eq(providerEvents.livemode, livemode),
    isNotNull(providerEvents.heldAt),
    isNull(providerEvents.processedAt),
  );

/**
 * Credits one paying workspace's held events in the order Stripe sent
 * them; true once none are left. A failure stops there, keeping the order,
 * and is tried again on the next run.
 */
async function resumeAccount(
  deps: ResumeDeps,
  input: { accountId: string; livemode: boolean; workspaceId: string },
): Promise<boolean> {
  const [first] = await deps.db
    .select({ at: min(providerEvents.receivedAt) })
    .from(providerEvents)
    .where(held(input.accountId, input.livemode));
  const batch = await deps.db
    .select({ id: providerEvents.id })
    .from(providerEvents)
    .where(held(input.accountId, input.livemode))
    .orderBy(asc(providerEvents.receivedAt), asc(providerEvents.id))
    .limit(PER_RUN);
  for (const { id } of batch) {
    if ((await deps.process(id)) === "held") return false;
  }
  if (batch.length === PER_RUN || !first?.at) return false;
  // Held sales count towards the months they were made in.
  await deps.collectFees(input.workspaceId, billingMonth(first.at));
  return true;
}

/**
 * Credits the sales held for workspaces that have since paid, so nothing
 * made while tracking was paused is lost: one workspace, queued with the
 * payment that unlocked it, or all of them in the daily safety net.
 */
export async function resumeHeldEvents(
  deps: ResumeDeps,
  input: { now: Date; workspaceId?: string | undefined },
): Promise<{ resumed: number }> {
  const accounts = await deps.db
    .selectDistinct({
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
        isNotNull(providerEvents.heldAt),
        isNull(providerEvents.processedAt),
        input.workspaceId
          ? eq(stripeConnections.workspaceId, input.workspaceId)
          : undefined,
      ),
    );
  let resumed = 0;
  for (const { accountId, livemode, workspaceId } of accounts) {
    if (!accountId || (await deps.paused(workspaceId, input.now))) continue;
    try {
      if (await resumeAccount(deps, { accountId, livemode, workspaceId })) {
        resumed += 1;
      }
    } catch (error) {
      deps.logger?.error(
        { err: error, workspaceId },
        "crediting held sales failed; tried again on the next run",
      );
    }
  }
  return { resumed };
}
