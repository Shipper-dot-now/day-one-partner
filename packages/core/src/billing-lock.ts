import type { BillingMonth } from "./billing.ts";
import type { Money } from "./money.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Days a payment problem has before the workspace locks. */
export const LOCK_AFTER_DAYS = 7;
/** Days before new affiliate sales are held until the workspace pays. */
export const PAUSE_AFTER_DAYS = 14;

/**
 * What's wrong with a workspace's billing, while billing is on:
 * - card_required: a new workspace that hasn't added a card yet (the hosted
 *   plan asks for one at the start; workspaces from before that don't have
 *   to). Nothing is owed;
 * - card_needed: a month went over the limit and its fee is owed, with no
 *   card on file to charge (none added, or its subscription ended). No card
 *   is fine until then;
 * - payment_failed: Stripe couldn't take the subscription's payment;
 * - fee_unpaid: a month went over the limit and its fee's card declined.
 */
export type BillingProblem =
  | "card_required"
  | "card_needed"
  | "payment_failed"
  | "fee_unpaid";

/**
 * How far a problem has gone:
 * - warning: everything works; the owner is told, by email and on the
 *   dashboard;
 * - locked: the dashboard and API are shut except billing; tracking and
 *   commissions carry on;
 * - paused: new affiliate sales are also held, and credited in order once
 *   the workspace pays, so nothing is lost.
 */
export type BillingStage = "warning" | "locked" | "paused";

export type UnpaidFee = {
  month: BillingMonth;
  fee: Money;
  /** Stripe's page where the owner pays it, with any card. */
  payUrl: string;
  declinedAt: Date;
};

/** A month's fee that's owed but can't be charged: there's no card. */
export type OwedFee = {
  month: BillingMonth;
  fee: Money;
  /** The day it was due, as the owner was told. */
  since: Date;
};

export type BillingStanding = {
  problem: BillingProblem;
  stage: BillingStage;
  /** When the problem started; null only for a failed subscription with no record of when. */
  since: Date | null;
  locksAt: Date | null;
  pausesAt: Date | null;
  /** The fee owed; `payUrl` once it's on an invoice, null while there's no card. */
  fee: { month: BillingMonth; fee: Money; payUrl: string | null } | null;
};

/** Subscription states with a card that's being charged. */
const PAYING = new Set(["active", "trialing"]);
/** Subscription states whose payment failed or is held up. */
const FAILED = new Set(["past_due", "unpaid", "paused", "incomplete"]);

const after = (since: Date, days: number) =>
  new Date(since.getTime() + days * DAY_MS);

/**
 * The subscription's problem: its payment failing, or, with no card, a fee
 * owed that can't be charged. Without a card and owing nothing, all is well.
 */
function subscriptionProblem(input: {
  status: string | null;
  problemSince: Date | null;
  owedFee: OwedFee | null;
}): { problem: BillingProblem; since: Date | null } | null {
  const status = input.status ?? "";
  if (PAYING.has(status)) return null;
  if (FAILED.has(status)) {
    return { problem: "payment_failed", since: input.problemSince };
  }
  return input.owedFee
    ? { problem: "card_needed", since: input.owedFee.since }
    : null;
}

function stageAt(since: Date | null, now: Date): BillingStage {
  if (!since) return "locked";
  if (now >= after(since, PAUSE_AFTER_DAYS)) return "paused";
  return now >= after(since, LOCK_AFTER_DAYS) ? "locked" : "warning";
}

/**
 * The workspace's billing problem and how far it's gone, or null while all
 * is well. The oldest problem sets the clock. A declined fee is the one
 * shown when there is one: Stripe's page for it takes a new card too.
 */
export function billingStanding(input: {
  subscriptionStatus: string | null;
  /** When the subscription stopped paying; null if it never had one. */
  problemSince: Date | null;
  unpaidFee: UnpaidFee | null;
  /** The oldest fee claimed but not yet on an invoice. */
  owedFee: OwedFee | null;
  now: Date;
}): BillingStanding | null {
  const { unpaidFee } = input;
  const candidates = [
    subscriptionProblem({
      status: input.subscriptionStatus,
      problemSince: input.problemSince,
      owedFee: input.owedFee,
    }),
    unpaidFee && {
      problem: "fee_unpaid" as const,
      since: unpaidFee.declinedAt,
    },
  ].filter((found) => found !== null);
  const [first, ...rest] = candidates;
  if (!first) return null;
  const oldest = rest.reduce(
    (a, b) => (!a.since || (b.since && a.since <= b.since) ? a : b),
    first,
  );
  const { since } = oldest;
  return {
    problem: unpaidFee ? "fee_unpaid" : oldest.problem,
    stage: stageAt(since, input.now),
    since,
    locksAt: since && after(since, LOCK_AFTER_DAYS),
    pausesAt: since && after(since, PAUSE_AFTER_DAYS),
    fee: feeOf(oldest.problem, unpaidFee, input.owedFee),
  };
}

/** The fee to show: a declined one, which Stripe's page takes, first. */
function feeOf(
  problem: BillingProblem,
  unpaid: UnpaidFee | null,
  owed: OwedFee | null,
): BillingStanding["fee"] {
  if (unpaid) {
    return { month: unpaid.month, fee: unpaid.fee, payUrl: unpaid.payUrl };
  }
  if (problem === "card_needed" && owed) {
    return { month: owed.month, fee: owed.fee, payUrl: null };
  }
  return null;
}

/** The standing of a new workspace whose card is still to be added. */
export const CARD_REQUIRED: BillingStanding = {
  problem: "card_required",
  stage: "locked",
  since: null,
  locksAt: null,
  pausesAt: null,
  fee: null,
};

/** The billing emails sent about a problem, by day since it started. */
export const BILLING_NOTICES = [
  { notice: "failed", afterDays: 0 },
  { notice: "locks_soon", afterDays: LOCK_AFTER_DAYS - 2 },
  { notice: "locked", afterDays: LOCK_AFTER_DAYS },
  { notice: "pauses_soon", afterDays: PAUSE_AFTER_DAYS - 2 },
  { notice: "paused", afterDays: PAUSE_AFTER_DAYS },
] as const;

export type BillingNotice =
  | (typeof BILLING_NOTICES)[number]["notice"]
  | "resolved";

/** The notices due for a problem by now, oldest first; none without a start. */
export function noticesDue(
  standing: BillingStanding,
  now: Date,
): BillingNotice[] {
  const { since } = standing;
  if (!since) return [];
  return BILLING_NOTICES.filter(
    ({ afterDays }) => now >= after(since, afterDays),
  ).map(({ notice }) => notice);
}
