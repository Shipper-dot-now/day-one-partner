import { billingMonth, money, monthlyFee, previousMonth } from "@dop/core";
import { billingCharges, workspaceBilling } from "@dop/db";
import { addUsageFee } from "@dop/stripe";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { type BillingDeps, storeUsage } from "./usage.ts";

/** Subscriptions still billed; a fee isn't added to a cancelled one. */
const BILLED = ["active", "past_due", "trialing"];
/** Last month's usage is final once late events have had time to land. */
const FINAL_FROM_DAY = 4;

/**
 * Adds last month's usage fee to each subscribed workspace's next invoice
 * (percentage plans only; Stripe charges flat plans by itself). The charge
 * row is claimed before Stripe is asked, so a crash part-way finishes the
 * same charge on the next run instead of making a second one.
 */
export async function chargeUsageFees(
  deps: BillingDeps,
  now: Date,
): Promise<{ charged: number }> {
  const { billing } = deps;
  if (billing?.plan.model !== "percentage") return { charged: 0 };
  if (now.getUTCDate() < FINAL_FROM_DAY) return { charged: 0 };
  const month = previousMonth(billingMonth(now));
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
  let charged = 0;
  for (const subscriber of subscribers) {
    const scope = {
      workspaceId: subscriber.workspaceId,
      livemode: deps.livemode,
      month,
    };
    const usage = await storeUsage(deps.db, {
      ...scope,
      basis: billing.basis,
      now,
    });
    const fee = monthlyFee(billing.plan, money(usage.usd, "USD"));
    if (fee.amount <= 0n) continue;

    await deps.db
      .insert(billingCharges)
      .values({ ...scope, usage: usage.usd, amount: fee.amount })
      .onConflictDoNothing();
    const key = and(
      eq(billingCharges.workspaceId, scope.workspaceId),
      eq(billingCharges.livemode, scope.livemode),
      eq(billingCharges.month, month),
    );
    const [charge] = await deps.db.select().from(billingCharges).where(key);
    if (!charge || charge.stripeInvoiceItemId) continue;
    // The claimed amount, not a re-measured one: a retry charges the same.
    const itemId = await addUsageFee(deps.billingStripe, {
      customerId: subscriber.stripeCustomerId,
      workspaceId: subscriber.workspaceId,
      month,
      fee: money(charge.amount, "USD"),
    });
    await deps.db
      .update(billingCharges)
      .set({ stripeInvoiceItemId: itemId })
      .where(key);
    charged += 1;
  }
  return { charged };
}
