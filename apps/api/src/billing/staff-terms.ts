import {
  type BillingMonth,
  type BillingPlan,
  type BillingTerms,
  billingMonth,
  parseMoney,
  termsChangeProblem,
} from "@dop/core";
import { billingTerms, type Database, termsVersionOf, user } from "@dop/db";
import { checkBillingPrice, type Stripe } from "@dop/stripe";
import type { z } from "@hono/zod-openapi";
import { desc, eq } from "drizzle-orm";
import type { AppDeps } from "../context.ts";
import { termsNow } from "./status.ts";
import {
  type SaveBillingTermsJson,
  type StaffBillingJson,
  termsJson,
} from "./terms-json.ts";

type Billing = AppDeps["billing"];
type Scope = { livemode: boolean; now: Date };

/** The current terms, the env's defaults and every saved version. */
export async function staffBilling(
  db: Database,
  billing: Billing,
  scope: Scope,
): Promise<z.infer<typeof StaffBillingJson>> {
  const rows = await db
    .select({ terms: billingTerms, savedBy: user.email })
    .from(billingTerms)
    .leftJoin(user, eq(user.id, billingTerms.createdBy))
    .where(eq(billingTerms.livemode, scope.livemode))
    .orderBy(desc(billingTerms.createdAt));
  const saved = rows.map(({ terms, savedBy }) =>
    termsJson(termsVersionOf(terms), {
      startsMonth: terms.startsMonth,
      savedAt: terms.createdAt,
      savedBy,
    }),
  );
  const current = await termsNow(db, billing, scope);
  const thisMonth = billingMonth(scope.now);
  // Which saved version (if any) the current terms came from: the latest
  // start this month or before, the newest save on a tie (as termsForMonth).
  // `saved` is newest first, so the first of the latest start wins.
  const started = saved.filter(
    (version) => version.startsMonth && version.startsMonth <= thisMonth,
  );
  const latestStart = started.reduce<string | null>(
    (latest, { startsMonth }) =>
      startsMonth && (!latest || startsMonth > latest) ? startsMonth : latest,
    null,
  );
  const source = started.find((version) => version.startsMonth === latestStart);
  return {
    enabled: billing !== null,
    livemode: scope.livemode,
    thisMonth,
    current: current ? currentJson(current, source ?? null) : null,
    defaults: billing?.defaults ? termsJson(billing.defaults, null) : null,
    saved,
  };
}

function currentJson(
  terms: BillingTerms,
  source: z.infer<typeof StaffBillingJson>["saved"][number] | null,
) {
  if (!source?.startsMonth || !source.savedAt) return termsJson(terms, null);
  return termsJson(terms, {
    startsMonth: source.startsMonth,
    savedAt: new Date(source.savedAt),
    savedBy: source.savedBy,
  });
}

/** Basis points from a percentage, exactly: "1.5" → 150. */
function basisPoints(percentage: string): number {
  const [whole = "0", fraction = ""] = percentage.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export type SaveProblem =
  | "rate_missing"
  | "rate_out_of_range"
  | "fee_missing"
  | "mrr_needs_monthly_fee"
  | NonNullable<ReturnType<typeof termsChangeProblem>>
  | NonNullable<Awaited<ReturnType<typeof checkBillingPrice>>>;

function planFrom(
  input: z.infer<typeof SaveBillingTermsJson>,
): BillingPlan | SaveProblem {
  const freeUpTo = parseMoney(input.freeUpToUsd, "USD");
  if (input.model === "flat") return { model: "flat", freeUpTo };
  if (input.model === "monthly_fee") {
    const fee = input.monthlyFeeUsd
      ? parseMoney(input.monthlyFeeUsd, "USD")
      : null;
    if (!fee || fee.amount <= 0n) return "fee_missing";
    return { model: "monthly_fee", freeUpTo, fee };
  }
  if (!input.ratePercent) return "rate_missing";
  const rate = basisPoints(input.ratePercent);
  if (rate < 1 || rate > 10_000) return "rate_out_of_range";
  return { model: "percentage", freeUpTo, basisPoints: rate };
}

/**
 * Saves new terms after checking they can apply: never to a month that
 * has passed, no switch to another kind of plan mid-month, and a Stripe
 * price that can carry the plan. Rows are only ever added.
 */
export async function saveTerms(
  deps: { db: Database; stripe: Stripe; billing: Billing },
  input: Scope & {
    terms: z.infer<typeof SaveBillingTermsJson>;
    staffUserId: string;
  },
): Promise<SaveProblem | null> {
  const plan = planFrom(input.terms);
  if (typeof plan === "string") return plan;
  if (input.terms.basis === "mrr" && plan.model !== "monthly_fee") {
    return "mrr_needs_monthly_fee";
  }
  const next: BillingTerms = {
    plan,
    basis: input.terms.basis,
    priceId: input.terms.priceId,
  };
  const startsMonth = input.terms.startsMonth as BillingMonth;
  const problem = termsChangeProblem({
    startsMonth,
    thisMonth: billingMonth(input.now),
    current: await termsNow(deps.db, deps.billing, input),
    next,
  });
  if (problem) return problem;
  const priceProblem = await checkBillingPrice(deps.stripe, {
    priceId: next.priceId,
    model: plan.model,
  });
  if (priceProblem) return priceProblem;

  await deps.db.insert(billingTerms).values({
    livemode: input.livemode,
    startsMonth,
    model: plan.model,
    freeUpTo: plan.freeUpTo.amount,
    rateBasisPoints: plan.model === "percentage" ? plan.basisPoints : null,
    monthlyFee: plan.model === "monthly_fee" ? plan.fee.amount : null,
    basis: next.basis,
    priceId: next.priceId,
    createdBy: input.staffUserId,
  });
  return null;
}

/** What each problem means, for the staff member who hit it. */
export const saveProblemText: Record<SaveProblem, string> = {
  rate_missing: "Enter the percentage for a percentage plan.",
  rate_out_of_range: "The percentage must be between 0.01 and 100.",
  fee_missing: "Enter the fee for each month over the limit, more than $0.",
  mrr_needs_monthly_fee: "MRR needs a fixed fee for each month over the limit.",
  month_passed: "Terms can't start in a month that has already passed.",
  model_switch_this_month:
    "Switching to another kind of plan starts next month at the earliest, so nobody pays two kinds for one month.",
  price_missing: "There's no such price in our Stripe account.",
  price_inactive: "That Stripe price is archived. Use an active price.",
  price_not_monthly: "The Stripe price must bill every month.",
  price_not_usd: "The Stripe price must be in US dollars.",
  price_not_zero:
    "A percentage or monthly-fee plan needs a $0 monthly price: the fee is added to the invoice separately.",
};
