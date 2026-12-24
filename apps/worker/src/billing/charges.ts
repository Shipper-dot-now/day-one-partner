import {
  type BillingMonth,
  type BillingTerms,
  billingMonth,
  chargedAfterMonth,
  money,
  monthlyFee,
  previousMonth,
} from "@dop/core";
import {
  billingCharges,
  billingTermsFor,
  freeWorkspaceIds,
  type WorkspaceBilling,
  workspaceBilling,
} from "@dop/db";
import { addUsageFee, refuseBlockedCountry } from "@dop/stripe";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { mayCharge } from "./fee-notice.ts";
import type { FeeDeps } from "./fee-records.ts";
import { requireProcessedAdjustments } from "./resume.ts";
import { storeUsage } from "./usage.ts";

/** Subscriptions still billed; a fee isn't added to a cancelled one. */
export const BILLED = ["active", "past_due", "trialing"];
/** Last month's usage is final once late events have had time to land. */
const FINAL_FROM_DAY = 4;

type Charge = {
  deps: FeeDeps;
  subscriber: WorkspaceBilling;
  month: BillingMonth;
  terms: BillingTerms;
  now: Date;
};

/**
 * One workspace's fee for the month, at most once. A fee already claimed
 * is finished as claimed, before anything is measured again: a retry
 * charges exactly what the first try set out to.
 */
async function chargeOne({ deps, subscriber, month, terms, now }: Charge) {
  const scope = {
    workspaceId: subscriber.workspaceId,
    livemode: deps.livemode,
    month,
  };
  const key = and(
    eq(billingCharges.workspaceId, scope.workspaceId),
    eq(billingCharges.livemode, scope.livemode),
    eq(billingCharges.month, month),
  );
  let [charge] = await deps.db.select().from(billingCharges).where(key);
  if (!charge) {
    // MRR terms are always a monthly fee.
    if (terms.basis === "mrr") return false;
    await requireProcessedAdjustments(deps.db, scope);
    const usage = await storeUsage(deps.db, {
      ...scope,
      basis: terms.basis,
      now,
    });
    const fee = monthlyFee(terms.plan, money(usage.usd, "USD"));
    if (fee.amount <= 0n) return false;
    await deps.db
      .insert(billingCharges)
      .values({ ...scope, usage: usage.usd, amount: fee.amount })
      .onConflictDoNothing();
    [charge] = await deps.db.select().from(billingCharges).where(key);
  }
  if (!charge || charge.stripeInvoiceItemId) return false;
  if (!(await mayCharge(deps, charge, now))) return false;
  if (
    await refuseBlockedCountry(deps.db, deps.billingStripe, { ...scope, now })
  ) {
    return false;
  }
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
  return true;
}

/**
 * Adds last month's percentage fee to each subscribed workspace's next
 * invoice, a week after emailing its owner about it, on the terms in force last month. Stripe charges flat plans by
 * itself, and monthly fees are charged as the month goes over (fees.ts). Each charge is claimed before
 * Stripe is asked, so a crash part-way finishes the same charge on the next
 * run instead of making a second one. One workspace failing doesn't hold up the others;
 * it's tried again on the next daily run. Free workspaces are skipped.
 */
export async function chargeUsageFees(
  deps: FeeDeps,
  now: Date,
): Promise<{ charged: number; failed: number }> {
  if (now.getUTCDate() < FINAL_FROM_DAY) return { charged: 0, failed: 0 };
  const month = previousMonth(billingMonth(now));
  const terms = await billingTermsFor(deps.db, {
    livemode: deps.livemode,
    month,
    defaults: deps.billing,
  });
  if (!terms || !chargedAfterMonth(terms.plan)) {
    return { charged: 0, failed: 0 };
  }
  const subscribers = await deps.db
    .select()
    .from(workspaceBilling)
    .where(
      and(
        eq(workspaceBilling.livemode, deps.livemode),
        isNotNull(workspaceBilling.stripeSubscriptionId),
        inArray(workspaceBilling.subscriptionStatus, BILLED),
      ),
    )
    .orderBy(asc(workspaceBilling.workspaceId));
  const free = await freeWorkspaceIds(deps.db);
  let charged = 0;
  let failed = 0;
  for (const subscriber of subscribers) {
    if (free.has(subscriber.workspaceId)) continue;
    try {
      if (await chargeOne({ deps, subscriber, month, terms, now })) {
        charged += 1;
      }
    } catch (error) {
      failed += 1;
      deps.logger?.error(
        { err: error, workspaceId: subscriber.workspaceId, month },
        "adding the usage fee failed; tried again on the next run",
      );
    }
  }
  return { charged, failed };
}
