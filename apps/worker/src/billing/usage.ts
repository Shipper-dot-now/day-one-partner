import {
  type BillingMonth,
  billingMonth,
  previousMonth,
  type UsageBasis,
} from "@dop/core";
import {
  affiliateRevenue,
  billingTermsFor,
  billingUsage,
  type Database,
  type Executor,
  stripeConnections,
} from "@dop/db";
import type { BillingConfig, Stripe } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { totalRevenue } from "./total-revenue.ts";

export type BillingDeps = {
  db: Database;
  livemode: boolean;
  /**
   * The install's default terms from its env, null when it sets no price.
   * Terms our staff saved win from the month they start.
   */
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
 * The months whose usage needs counting in the background: this month, and
 * last month too for the first three days, while late events land. Only
 * those measured on all revenue: referred revenue is added up live
 * whenever it's shown, and when a month is billed. Empty while billing is
 * off.
 */
async function openMonths(
  deps: BillingDeps,
  now: Date,
): Promise<{ month: BillingMonth; basis: UsageBasis }[]> {
  const thisMonth = billingMonth(now);
  const candidates =
    now.getUTCDate() <= 3 ? [previousMonth(thisMonth), thisMonth] : [thisMonth];
  const months: { month: BillingMonth; basis: UsageBasis }[] = [];
  for (const month of candidates) {
    const terms = await billingTermsFor(deps.db, {
      livemode: deps.livemode,
      month,
      defaults: deps.billing,
    });
    if (terms?.basis === "total_revenue") {
      months.push({ month, basis: terms.basis });
    }
  }
  return months;
}

async function measureWorkspace(
  deps: BillingDeps,
  input: {
    workspaceId: string;
    months: { month: BillingMonth; basis: UsageBasis }[];
    now: Date;
  },
): Promise<void> {
  for (const { month, basis } of input.months) {
    await storeUsage(deps.db, {
      workspaceId: input.workspaceId,
      livemode: deps.livemode,
      month,
      basis,
      now: input.now,
    });
  }
}

/**
 * Measures one workspace again, after a payment, refund, dispute or review
 * changed its revenue (see queueUsageRecount). This is what keeps the
 * Billing page current; nothing is measured for workspaces with no news.
 */
export async function recountUsage(
  deps: BillingDeps,
  input: { workspaceId: string; now: Date },
): Promise<{ months: number }> {
  const months = await openMonths(deps, input.now);
  await measureWorkspace(deps, { ...input, months });
  return { months: months.length };
}

/**
 * Measures every workspace with Stripe connected, once a day: a safety net
 * behind the recounts that follow each change, catching anything that
 * changes revenue without telling us (an import, a fix to old data).
 */
export async function refreshUsage(
  deps: BillingDeps,
  now: Date,
): Promise<{ workspaces: number }> {
  const months = await openMonths(deps, now);
  if (months.length === 0) return { workspaces: 0 };
  const workspaces = await deps.db
    .selectDistinct({ id: stripeConnections.workspaceId })
    .from(stripeConnections)
    .where(eq(stripeConnections.livemode, deps.livemode));
  for (const { id } of workspaces) {
    await measureWorkspace(deps, { workspaceId: id, months, now });
  }
  return { workspaces: workspaces.length };
}
