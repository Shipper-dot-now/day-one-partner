import { billingMonth } from "@dop/core";
import { payoutAccounts, payoutSchedules } from "@dop/db";
import {
  createPayoutBatch,
  MANAGED_SEND_MAX,
  requestPayoutSend,
} from "@dop/payouts";
import { PAYPAL_BATCH_MAX } from "@dop/providers";
import { and, eq, isNull, lte, ne, or } from "drizzle-orm";
import { canSend, type PayoutSendingDeps } from "./sender.ts";

const notRunIn = (month: string) =>
  or(
    isNull(payoutSchedules.lastRunMonth),
    ne(payoutSchedules.lastRunMonth, month),
  );

/** Schedules due by today that haven't run this month. */
function dueSchedules(deps: PayoutSendingDeps, now: Date) {
  return deps.db
    .select()
    .from(payoutSchedules)
    .where(
      and(
        eq(payoutSchedules.livemode, deps.livemode),
        lte(payoutSchedules.dayOfMonth, now.getUTCDate()),
        notRunIn(billingMonth(now)),
      ),
    );
}

/** Takes this month's run, so two workers never both make it. */
async function claim(
  deps: PayoutSendingDeps,
  input: { workspaceId: string; month: string },
) {
  const claimed = await deps.db
    .update(payoutSchedules)
    .set({ lastRunMonth: input.month })
    .where(
      and(
        eq(payoutSchedules.workspaceId, input.workspaceId),
        eq(payoutSchedules.livemode, deps.livemode),
        notRunIn(input.month),
      ),
    )
    .returning({ workspaceId: payoutSchedules.workspaceId });
  return claimed.length > 0;
}

/** Sends the new batch's payouts through every connected account. */
async function sendThroughAccounts(
  deps: PayoutSendingDeps,
  input: { workspaceId: string; batchId: string; now: Date },
) {
  const accounts = await deps.db
    .select({ provider: payoutAccounts.provider })
    .from(payoutAccounts)
    .where(
      and(
        eq(payoutAccounts.workspaceId, input.workspaceId),
        eq(payoutAccounts.livemode, deps.livemode),
        eq(payoutAccounts.status, "active"),
      ),
    );
  for (const { provider } of accounts) {
    // Only providers that can send automatically (see senderFor).
    if (provider === "wise" || !canSend(deps, provider)) continue;
    await deps.db.transaction((tx) =>
      requestPayoutSend(tx, {
        ...input,
        livemode: deps.livemode,
        provider,
        boss: deps.boss,
        maxPerSend:
          provider === "managed" ? MANAGED_SEND_MAX : PAYPAL_BATCH_MAX,
      }),
    );
  }
}

/**
 * Pays promoters automatically: once a month, on the workspace's day (or
 * the first run after it), everyone ready goes into a batch and is sent
 * through the connected account for their payout method. Promoters paid
 * some other way stay in the batch for the company to pay by hand.
 */
export async function runPayoutSchedules(
  deps: PayoutSendingDeps,
  now = new Date(),
): Promise<{ ran: number }> {
  const month = billingMonth(now);
  let ran = 0;
  for (const schedule of await dueSchedules(deps, now)) {
    const { workspaceId } = schedule;
    if (!(await claim(deps, { workspaceId, month }))) continue;
    const unclaim = () =>
      deps.db
        .update(payoutSchedules)
        .set({ lastRunMonth: schedule.lastRunMonth })
        .where(
          and(
            eq(payoutSchedules.workspaceId, workspaceId),
            eq(payoutSchedules.livemode, deps.livemode),
          ),
        );
    try {
      const batch = await createPayoutBatch(deps.db, {
        workspaceId,
        livemode: deps.livemode,
        userId: null,
        now,
        managedCurrencies: deps.managedPayouts?.terms.currencies ?? [],
      });
      if (batch.ok)
        await sendThroughAccounts(deps, {
          workspaceId,
          batchId: batch.batchId,
          now,
        });
      ran += 1;
      deps.logger.info(
        { workspaceId, batch: batch.ok ? batch.batchId : batch.reason },
        "automatic payouts",
      );
    } catch (error) {
      // Tried again on the next hourly run. Nothing pays twice: a new
      // batch leaves out everyone already in an open payout.
      await unclaim();
      deps.logger.error(
        { err: error, workspaceId },
        "automatic payouts failed; tried again next hour",
      );
    }
  }
  return { ran };
}
