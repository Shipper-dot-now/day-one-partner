import type { Schemas } from "@dop/api-client";
import { formatMoney } from "@/lib/money";

type Billing = Schemas["Billing"];
type Plan = NonNullable<Billing["plan"]>;
type Money = Plan["freeUpTo"];

const basisLabels: Record<Plan["basis"], string> = {
  affiliate_revenue: "revenue your affiliates bring in",
  total_revenue: "your revenue",
  mrr: "your MRR",
};

/** "$10,000", without cents when there are none. */
export const shortMoney = (amount: Money) =>
  formatMoney(amount).replace(/\.00$/, "");

const dateName = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
});
export const dateOf = (iso: string | null) =>
  iso ? dateName.format(new Date(iso)) : "";

const monthName = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
/** "2026-10" as "October 2026". */
export const monthOf = (month: string) =>
  monthName.format(new Date(`${month}-01`));

/** What the plan costs, in a sentence or two. */
export function planLine(plan: Plan): string {
  const limit = shortMoney(plan.freeUpTo);
  if (plan.basis === "mrr" && plan.monthlyFee) {
    return `Free until your business makes ${limit} a month. Then it's ${shortMoney(plan.monthlyFee)} a month, from the month after your MRR closes above that. Drop back under and you're back to $0.`;
  }
  const free = `Free for the first ${limit} of ${basisLabels[plan.basis]} each month`;
  if (plan.model === "percentage") {
    return `${free}, then ${plan.ratePercent}% of the rest.`;
  }
  if (plan.model === "monthly_fee" && plan.monthlyFee) {
    return `${free}. A month over that costs ${shortMoney(plan.monthlyFee)}; a month under it costs nothing.`;
  }
  return `${free}, then a flat monthly plan.`;
}

/** Why a card is asked for before anything is owed. */
export function firstCardLine(plan: Plan | null): string {
  if (!plan) return "We email you before the first charge.";
  const limit = shortMoney(plan.freeUpTo);
  return plan.basis === "mrr"
    ? `It's free until your business makes ${limit} a month. We don't charge your card before then, and we email you first.`
    : `${planLine(plan)} We email you before the first charge.`;
}

const SUBSCRIBED = new Set(["active", "past_due", "trialing"]);

/**
 * The plan in two or three words, under the workspace's name. On MRR terms
 * every workspace has a card, so having one doesn't mean it's paying.
 */
export function planLabel(billing: Billing | undefined): string {
  const { plan, overLimit, subscription } = billing ?? {};
  if (plan?.basis === "mrr") {
    return overLimit ? `Over ${shortMoney(plan.freeUpTo)} MRR` : "Free plan";
  }
  return SUBSCRIBED.has(subscription?.status ?? "") ? "Paid plan" : "Free plan";
}
