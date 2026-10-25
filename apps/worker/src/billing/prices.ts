import { billingMonth, termsForMonth } from "@dop/core";
import { billingTermsRows, termsVersionOf, workspaceBilling } from "@dop/db";
import type { Logger } from "@dop/logger";
import { moveSubscriptionPrice } from "@dop/stripe";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { BILLED } from "./charges.ts";
import type { BillingDeps } from "./usage.ts";

/**
 * Everyone is on the same terms. Subscriptions renew on the 1st, so each is
 * moved to the price of the month its next renewal starts, before that
 * renewal: the new price is charged from it, with nothing charged or
 * credited now, and a month is never billed on two plans. Safe to run
 * again: a subscription already on the price is only recorded as such. One
 * that fails is retried next hour without holding up the rest.
 */
export async function movePrices(
  deps: BillingDeps & { logger: Logger },
  now: Date,
): Promise<{ moved: number; failed: number }> {
  const versions = (await billingTermsRows(deps.db, deps.livemode)).map(
    termsVersionOf,
  );
  const subscribers = await deps.db
    .select()
    .from(workspaceBilling)
    .where(
      and(
        eq(workspaceBilling.livemode, deps.livemode),
        isNotNull(workspaceBilling.stripeSubscriptionId),
        inArray(workspaceBilling.subscriptionStatus, BILLED),
      ),
    );
  let moved = 0;
  let failed = 0;
  for (const subscriber of subscribers) {
    const { workspaceId, stripeSubscriptionId: subscriptionId } = subscriber;
    const renewal = billingMonth(subscriber.currentPeriodEnd ?? now);
    const terms = termsForMonth(versions, renewal, deps.billing);
    if (!terms || !subscriptionId) continue;
    if (subscriber.stripePriceId === terms.priceId) continue;
    try {
      const outcome = await moveSubscriptionPrice(deps.billingStripe, {
        subscriptionId,
        priceId: terms.priceId,
      });
      if (outcome === "moved") moved += 1;
      // Stripe's update event records it too; this spares a call next hour.
      await deps.db
        .update(workspaceBilling)
        .set({ stripePriceId: terms.priceId })
        .where(
          and(
            eq(workspaceBilling.workspaceId, workspaceId),
            eq(workspaceBilling.livemode, deps.livemode),
          ),
        );
    } catch (error) {
      failed += 1;
      deps.logger.error(
        { err: error, workspaceId, subscriptionId },
        "moving subscription to the current price failed",
      );
    }
  }
  return { moved, failed };
}
