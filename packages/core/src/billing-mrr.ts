import type { Money } from "./money.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days from the email about a fee to the charge. */
export const FEE_NOTICE_DAYS = 7;
/** Days a new workspace pays nothing, however big the company already is. */
export const FREE_START_DAYS = 30;

const after = (from: Date, days: number) =>
  new Date(from.getTime() + days * DAY_MS);

/** The day a fee announced now may be charged. */
export const chargeDateFor = (announcedAt: Date): Date =>
  after(announcedAt, FEE_NOTICE_DAYS);

/** When a workspace's free start ends at the latest. */
export const freeStartEnds = (startedAt: Date): Date =>
  after(startedAt, FREE_START_DAYS);

/**
 * Whether a workspace's free start was used up by `at`: 30 days, or its
 * first `freeUpTo` of affiliate revenue, whichever comes first. A month
 * that began before then is free, even if the company was over the limit
 * when it signed up.
 */
export function freeStartOver(input: {
  startedAt: Date;
  /** What its affiliates brought in from the start until `at`. */
  affiliateRevenue: Money;
  freeUpTo: Money;
  at: Date;
}): boolean {
  return (
    input.at >= freeStartEnds(input.startedAt) ||
    input.affiliateRevenue.amount > input.freeUpTo.amount
  );
}
