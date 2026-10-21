import { billingMonth, isOverLimit, money, monthlyFee } from "@dop/core";
import {
  billingUsage,
  type Database,
  type WorkspaceBilling,
  workspaceBilling,
} from "@dop/db";
import { z } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import type { AppDeps } from "../context.ts";
import type { BillingJson } from "./json.ts";

type Billing = NonNullable<AppDeps["billing"]>;

const OtherCurrencies = z.record(z.string(), z.string());

/** Basis points as a percentage, exactly: 150 → "1.50". */
const percent = (basisPoints: number) =>
  `${Math.floor(basisPoints / 100)}.${String(basisPoints % 100).padStart(2, "0")}`;

/** The workspace's billing row with our Stripe account, if it has one. */
export async function billingRowOf(
  db: Database,
  input: { workspaceId: string; livemode: boolean },
): Promise<WorkspaceBilling | null> {
  const [row] = await db
    .select()
    .from(workspaceBilling)
    .where(
      and(
        eq(workspaceBilling.workspaceId, input.workspaceId),
        eq(workspaceBilling.livemode, input.livemode),
      ),
    );
  return row ?? null;
}

const OFF: z.infer<typeof BillingJson> = {
  enabled: false,
  plan: null,
  usage: null,
  overLimit: false,
  estimatedFee: null,
  subscription: null,
};

/** Where the workspace stands this month, from the worker's last measure. */
export async function billingStatus(
  db: Database,
  billing: Billing | null,
  input: { workspaceId: string; livemode: boolean; now: Date },
): Promise<z.infer<typeof BillingJson>> {
  if (!billing) return OFF;
  const { plan, basis } = billing.config;
  const [usage] = await db
    .select()
    .from(billingUsage)
    .where(
      and(
        eq(billingUsage.workspaceId, input.workspaceId),
        eq(billingUsage.livemode, input.livemode),
        eq(billingUsage.month, billingMonth(input.now)),
      ),
    );
  const row = await billingRowOf(db, input);
  const used = money(usage?.amount ?? 0n, "USD");
  const json = (m: ReturnType<typeof money>) => ({
    amount: m.amount.toString(),
    currency: m.currency,
  });
  return {
    enabled: true,
    plan: {
      model: plan.model,
      freeUpTo: json(plan.freeUpTo),
      ratePercent:
        plan.model === "percentage" ? percent(plan.basisPoints) : null,
      basis,
    },
    usage: usage
      ? {
          month: usage.month,
          amount: json(used),
          otherCurrencies: Object.entries(
            OtherCurrencies.parse(usage.otherCurrencies),
          ).map(([currency, amount]) => ({ amount, currency })),
          computedAt: usage.computedAt.toISOString(),
        }
      : null,
    overLimit: isOverLimit(plan, used),
    estimatedFee:
      plan.model === "percentage" ? json(monthlyFee(plan, used)) : null,
    subscription: row?.subscriptionStatus
      ? {
          status: row.subscriptionStatus,
          currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
        }
      : null,
  };
}
