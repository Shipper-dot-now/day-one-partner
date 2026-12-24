import {
  type BillingStanding,
  type BillingTerms,
  billingMonth,
  CARD_REQUIRED,
  isOverLimit,
  money,
  monthlyFee,
} from "@dop/core";
import {
  affiliateRevenue,
  billingTermsFor,
  billingUsage,
  type Database,
  isFreeWorkspace,
  keepsEarlierTerms,
  type WorkspaceBilling,
  workspaceBilling,
  workspaceStanding,
} from "@dop/db";
import { z } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import type { AppDeps } from "../context.ts";
import { freeStartEndsAt, upcomingFee } from "./fees-ahead.ts";
import type { BillingJson, BillingStandingJson } from "./json.ts";
import { percent } from "./terms-json.ts";

type Billing = NonNullable<AppDeps["billing"]>;

const OtherCurrencies = z.record(z.string(), z.string());

/**
 * The terms this month is billed on: those our staff saved for it, else
 * the env's defaults. Null while billing is off.
 */
export async function termsNow(
  db: Database,
  billing: Billing | null,
  input: { livemode: boolean; now: Date },
): Promise<BillingTerms | null> {
  if (!billing) return null;
  return await billingTermsFor(db, {
    livemode: input.livemode,
    month: billingMonth(input.now),
    defaults: billing.defaults,
  });
}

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

/**
 * Whether the workspace still has to add its first card: billing is on, it
 * joined after a card became part of signing up, and it never had one. A
 * flat plan charges as soon as it's subscribed to, so it asks for no card
 * ahead.
 */
async function needsFirstCard(
  db: Database,
  billing: Billing,
  input: { workspaceId: string; livemode: boolean; now: Date },
): Promise<boolean> {
  const terms = await termsNow(db, billing, input);
  if (!terms || terms.plan.model === "flat") return false;
  const row = await billingRowOf(db, input);
  // A card turned away for its billing country is no card.
  if (row?.stripeSubscriptionId && !row.countryRefusedAt) return false;
  if (await isFreeWorkspace(db, input.workspaceId)) return false;
  return !(await keepsEarlierTerms(db, input.workspaceId));
}

/** Where the workspace's billing stands; null when all is well or it's off. */
export async function standingOf(
  db: Database,
  billing: Billing | null,
  input: { workspaceId: string; livemode: boolean; now: Date },
): Promise<BillingStanding | null> {
  if (!billing) return null;
  if (await needsFirstCard(db, billing, input)) return CARD_REQUIRED;
  return await workspaceStanding(db, { ...input, defaults: billing.defaults });
}

/** Whether the workspace's affiliate tracking is paused for not paying. */
export async function trackingIsPaused(
  deps: Pick<AppDeps, "db" | "billing" | "stripe">,
  workspaceId: string,
): Promise<boolean> {
  const standing = await standingOf(deps.db, deps.billing, {
    workspaceId,
    livemode: deps.stripe.livemode,
    now: new Date(),
  });
  return standing?.stage === "paused";
}

/**
 * The standing as JSON. Stripe's pay page, with the company's billing
 * details, is for the owner.
 */
export function standingJson(
  standing: BillingStanding | null,
  isOwner: boolean,
): z.infer<typeof BillingStandingJson> | null {
  if (!standing) return null;
  const { fee } = standing;
  return {
    problem: standing.problem,
    stage: standing.stage,
    locksAt: standing.locksAt?.toISOString() ?? null,
    pausesAt: standing.pausesAt?.toISOString() ?? null,
    month: fee?.month ?? null,
    fee: fee
      ? { amount: fee.fee.amount.toString(), currency: fee.fee.currency }
      : null,
    payUrl: fee && isOwner ? fee.payUrl : null,
  };
}

const OFF: z.infer<typeof BillingJson> = {
  enabled: false,
  free: false,
  plan: null,
  usage: null,
  overLimit: false,
  estimatedFee: null,
  upcomingFee: null,
  freeStartEndsAt: null,
  keepsEarlierTerms: false,
  subscription: null,
  visitorCountry: null,
  standing: null,
};

type MonthUsage = {
  month: string;
  usd: bigint;
  other: { amount: string; currency: string }[];
  computedAt: Date;
};

/**
 * This month's usage. Referred revenue is added up from what's recorded,
 * right now, so a sale shows as soon as it's saved. All revenue reads weeks
 * of raw Stripe events, and MRR the company's subscriptions, both too heavy
 * for every page view, so they come from the worker's last count (refreshed
 * after each change, MRR at most hourly).
 */
async function usageNow(
  db: Database,
  input: {
    workspaceId: string;
    livemode: boolean;
    now: Date;
    basis: BillingTerms["basis"];
  },
): Promise<MonthUsage | null> {
  const month = billingMonth(input.now);
  if (input.basis === "affiliate_revenue") {
    const revenue = await affiliateRevenue(db, { ...input, month });
    return {
      month,
      usd: revenue.get("USD") ?? 0n,
      other: [...revenue]
        .filter(([currency, amount]) => currency !== "USD" && amount > 0n)
        .map(([currency, amount]) => ({ amount: amount.toString(), currency })),
      computedAt: input.now,
    };
  }
  const [stored] = await db
    .select()
    .from(billingUsage)
    .where(
      and(
        eq(billingUsage.workspaceId, input.workspaceId),
        eq(billingUsage.livemode, input.livemode),
        eq(billingUsage.month, month),
        eq(billingUsage.basis, input.basis),
      ),
    );
  if (!stored) return null;
  return {
    month,
    usd: stored.amount,
    other: Object.entries(OtherCurrencies.parse(stored.otherCurrencies)).map(
      ([currency, amount]) => ({ amount, currency }),
    ),
    computedAt: stored.computedAt,
  };
}

/** Where the workspace stands this month; nothing to show when it's free. */
export async function billingStatus(
  db: Database,
  billing: Billing | null,
  input: {
    workspaceId: string;
    livemode: boolean;
    now: Date;
    isOwner: boolean;
    visitorCountry: string | null;
  },
): Promise<z.infer<typeof BillingJson>> {
  const terms = await termsNow(db, billing, input);
  if (!terms) return OFF;
  if (await isFreeWorkspace(db, input.workspaceId)) {
    return { ...OFF, free: true };
  }
  const { plan, basis } = terms;
  const usage = await usageNow(db, { ...input, basis });
  const row = await billingRowOf(db, input);
  const used = money(usage?.usd ?? 0n, "USD");
  const json = (m: ReturnType<typeof money>) => ({
    amount: m.amount.toString(),
    currency: m.currency,
  });
  return {
    enabled: true,
    free: false,
    plan: {
      model: plan.model,
      freeUpTo: json(plan.freeUpTo),
      ratePercent:
        plan.model === "percentage" ? percent(plan.basisPoints) : null,
      monthlyFee: plan.model === "monthly_fee" ? json(plan.fee) : null,
      basis,
    },
    usage: usage
      ? {
          month: usage.month,
          amount: json(used),
          otherCurrencies: usage.other,
          computedAt: usage.computedAt.toISOString(),
        }
      : null,
    overLimit: isOverLimit(plan, used),
    // On MRR terms, this month's reading decides next month's fee.
    estimatedFee:
      plan.model === "flat" || basis === "mrr"
        ? null
        : json(monthlyFee(plan, used)),
    upcomingFee: await upcomingFee(db, input),
    freeStartEndsAt: await freeStartEndsAt(db, { ...input, terms }),
    keepsEarlierTerms: await keepsEarlierTerms(db, input.workspaceId),
    subscription: row?.subscriptionStatus
      ? {
          status: row.subscriptionStatus,
          currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
        }
      : null,
    visitorCountry: input.visitorCountry,
    standing: standingJson(await standingOf(db, billing, input), input.isOwner),
  };
}
