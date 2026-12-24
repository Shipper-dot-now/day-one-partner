import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";

/** What's wrong with the workspace's billing, and how far it's gone. */
export const BillingStandingJson = z
  .object({
    problem: z.enum([
      "card_required",
      "card_needed",
      "payment_failed",
      "fee_unpaid",
    ]),
    /**
     * warning: everything works for now; locked: only billing works;
     * paused: also, new affiliate sales are held until the workspace pays.
     * card_required is locked from the start: nothing is owed, the owner
     * only has to add a card.
     */
    stage: z.enum(["warning", "locked", "paused"]),
    /** When the workspace locks, and tracking pauses. */
    locksAt: z.iso.datetime().nullable(),
    pausesAt: z.iso.datetime().nullable(),
    /** The month that went over, "2026-10", and its fee; card_needed and fee_unpaid. */
    month: z.string().nullable(),
    fee: z.union([MoneyJson, z.null()]),
    /** fee_unpaid: Stripe's page to pay it; for the owner only. card_needed: null, adding a card pays it. */
    payUrl: z.string().nullable(),
  })
  .openapi("BillingStanding");

/** How a workspace is billed by us, and where it stands this month. */
export const BillingJson = z
  .object({
    /** False on installs without billing, and for free workspaces. */
    enabled: z.boolean(),
    /** The workspace is exempt from billing: it's never charged. */
    free: z.boolean(),
    plan: z.union([
      z.object({
        model: z.enum(["flat", "percentage", "monthly_fee"]),
        /** Monthly usage that stays free. */
        freeUpTo: MoneyJson,
        /** Percentage plans: the fee on usage above the free limit. */
        ratePercent: z.string().nullable(),
        /** Monthly-fee plans: the fee for each month over the limit. */
        monthlyFee: z.union([MoneyJson, z.null()]),
        basis: z.enum(["affiliate_revenue", "total_revenue", "mrr"]),
      }),
      z.null(),
    ]),
    usage: z.union([
      z.object({
        month: z.string(),
        /** Counted towards the limit (US dollars). */
        amount: MoneyJson,
        /** Other currencies, shown but not counted. */
        otherCurrencies: z.array(MoneyJson),
        computedAt: z.iso.datetime(),
      }),
      z.null(),
    ]),
    overLimit: z.boolean(),
    /** Plans billed on the month's own usage: this month's fee so far. */
    estimatedFee: z.union([MoneyJson, z.null()]),
    /** The next fee, once the owner was emailed about it. */
    upcomingFee: z.union([
      z.object({
        month: z.string(),
        amount: MoneyJson,
        chargeFrom: z.iso.datetime(),
      }),
      z.null(),
    ]),
    /**
     * MRR plans, for a company over the limit when it joined: it pays
     * nothing until then, or its first free amount of affiliate revenue.
     */
    freeStartEndsAt: z.iso.datetime().nullable(),
    /**
     * From before MRR billing: a month also stays free while affiliates
     * bring in no more than the limit, and a card is optional.
     */
    keepsEarlierTerms: z.boolean(),
    subscription: z.union([
      z.object({
        status: z.string(),
        currentPeriodEnd: z.iso.datetime().nullable(),
      }),
      z.null(),
    ]),
    /**
     * The country you're calling from, by IP, to start the billing country
     * on; null when it isn't known.
     */
    visitorCountry: z.string().nullable(),
    /** Set while something's wrong with the workspace's billing. */
    standing: z.union([BillingStandingJson, z.null()]),
  })
  .openapi("Billing");
