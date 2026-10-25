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
};

/**
 * The terms in a sentence: "Free up to $10,000 of referred revenue a
 * month, then 1.50% of the rest" or "…, then the flat price".
 */
export function describeTerms(terms: Terms): string {
  const free = `Free up to ${formatMoney(terms.freeUpTo)} of ${basisText[terms.basis]} a month`;
  return terms.model === "percentage"
    ? `${free}, then ${terms.ratePercent}% of the rest`
    : `${free}, then the flat subscription price`;
}
