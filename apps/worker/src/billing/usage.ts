import {
  type BillingMonth,
  billingMonth,
  previousMonth,
  type UsageBasis,
} from "@dop/core";
import {
  billingUsage,
  type Database,
  type Executor,
  stripeConnections,
} from "@dop/db";
import type { BillingConfig, Stripe } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { affiliateRevenue } from "./affiliate-revenue.ts";
import { totalRevenue } from "./total-revenue.ts";

export type BillingDeps = {
  db: Database;
  livemode: boolean;
  /** Null when billing is off. */
  billing: BillingConfig | null;
  /** Our own Stripe account, which bills workspaces. */
  billingStripe: Stripe;
};

/** Usage is billed in US dollars; other currencies are shown, not counted. */
export type Usage = { usd: bigint; other: Record<string, string> };

const measures: Record<
  UsageBasis,
  typeof affiliateRevenue | typeof totalRevenue
> = {
  affiliate_revenue: affiliateRevenue,
  total_revenue: totalRevenue,
};

/** A workspace's usage for a month, measured fresh. */
export async function measureUsage(
  db: Executor,
  input: {
    workspaceId: string;
    livemode: boolean;
    month: BillingMonth;
    basis: UsageBasis;
  },
): Promise<Usage> {
  const revenue = await measures[input.basis](db, input);
  const other: Record<string, string> = {};
  for (const [currency, amount] of revenue) {
    if (currency !== "USD" && amount > 0n) other[currency] = amount.toString();
  }
  return { usd: revenue.get("USD") ?? 0n, other };
}

/** Measures a month and stores it for the dashboard and the month's fee. */
export async function storeUsage(
  db: Executor,
  input: {
    workspaceId: string;
    livemode: boolean;
    month: BillingMonth;
    basis: UsageBasis;
    now: Date;
  },
): Promise<Usage> {
  const usage = await measureUsage(db, input);
  const values = {
    basis: input.basis,
    amount: usage.usd,
    otherCurrencies: usage.other,
    computedAt: input.now,
  };
  await db
    .insert(billingUsage)
    .values({
      workspaceId: input.workspaceId,
      livemode: input.livemode,
      month: input.month,
      ...values,
    })
    .onConflictDoUpdate({
      target: [
        billingUsage.workspaceId,
        billingUsage.livemode,
        billingUsage.month,
      ],
      set: values,
    });
  return usage;
}

/**
 * Refreshes this month's usage for every workspace with Stripe connected,
 * and last month's too for the first three days, while late events land.
 */
export async function refreshUsage(
  deps: BillingDeps,
  now: Date,
): Promise<{ workspaces: number }> {
  const { billing } = deps;
  if (!billing) return { workspaces: 0 };
  const thisMonth = billingMonth(now);
  const months =
    now.getUTCDate() <= 3 ? [previousMonth(thisMonth), thisMonth] : [thisMonth];
  const workspaces = await deps.db
    .selectDistinct({ id: stripeConnections.workspaceId })
    .from(stripeConnections)
    .where(eq(stripeConnections.livemode, deps.livemode));
  for (const { id } of workspaces) {
    for (const month of months) {
      await storeUsage(deps.db, {
        workspaceId: id,
        livemode: deps.livemode,
        month,
        basis: billing.basis,
        now,
      });
    }
  }
  return { workspaces: workspaces.length };
}
