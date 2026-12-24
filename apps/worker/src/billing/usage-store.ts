import { type BillingMonth, billingMonth, type UsageBasis } from "@dop/core";
import {
  billingTermsFor,
  billingUsage,
  type Database,
  type Executor,
  type RevenueByCurrency,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import type { BillingConfig, Stripe } from "@dop/stripe";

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
  /** A client reading a company's own Stripe account, for its MRR. */
  stripeFor?: (connectionId: string) => Promise<Stripe>;
  logger?: Logger;
};

/** Usage is billed in US dollars; other currencies are shown, not counted. */
export type Usage = { usd: bigint; other: Record<string, string> };

/** Amounts by currency, as usage: dollars count, the rest is shown. */
export function usageOf(revenue: RevenueByCurrency): Usage {
  const other: Record<string, string> = {};
  for (const [currency, amount] of revenue) {
    if (currency !== "USD" && amount > 0n) other[currency] = amount.toString();
  }
  return { usd: revenue.get("USD") ?? 0n, other };
}

export type Measured = {
  workspaceId: string;
  livemode: boolean;
  month: BillingMonth;
  now: Date;
};

/** Keeps a month's usage as measured at `now`. */
export async function saveUsage(
  db: Executor,
  input: Measured & { basis: UsageBasis; usage: Usage },
): Promise<void> {
  const { usage } = input;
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
}

/** Whether this month's terms go by MRR. */
export async function billsOnMrr(
  deps: Pick<BillingDeps, "db" | "livemode" | "billing">,
  now: Date,
): Promise<boolean> {
  const terms = await billingTermsFor(deps.db, {
    livemode: deps.livemode,
    month: billingMonth(now),
    defaults: deps.billing,
  });
  return terms?.basis === "mrr";
}
