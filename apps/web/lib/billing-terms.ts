import type { Schemas } from "@dop/api-client";
import { formatMoney } from "./money.ts";

type Terms = Schemas["BillingTerms"];

/** This month and the next twelve, "2026-10" … "2027-10" (UTC). */
export function monthsFrom(thisMonth: string, count = 13): string[] {
  const [year = 0, month = 1] = thisMonth.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(Date.UTC(year, month - 1 + i, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

/** "2026-11" → "November 2026". */
export function monthName(month: string): string {
  const [year = 0, number = 1] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

const basisText: Record<Terms["basis"], string> = {
  affiliate_revenue: "referred revenue",
  total_revenue: "all revenue",
  mrr: "MRR",
};

/**
 * The terms in a sentence: "Free up to $10,000 of referred revenue a
 * month, then 1.50% of the rest", "…, then $49.00 for each month over it"
 * or "…, then the flat subscription price". MRR terms bill a month on how
 * the one before closed.
 */
export function describeTerms(terms: Terms): string {
  if (terms.basis === "mrr" && terms.monthlyFee) {
    return `Free up to ${formatMoney(terms.freeUpTo)} MRR, then ${formatMoney(terms.monthlyFee)} a month from the month after it closes above that`;
  }
  const free = `Free up to ${formatMoney(terms.freeUpTo)} of ${basisText[terms.basis]} a month`;
  if (terms.model === "percentage") {
    return `${free}, then ${terms.ratePercent}% of the rest`;
  }
  if (terms.model === "monthly_fee" && terms.monthlyFee) {
    return `${free}, then ${formatMoney(terms.monthlyFee)} for each month over it`;
  }
  return `${free}, then the flat subscription price`;
}
