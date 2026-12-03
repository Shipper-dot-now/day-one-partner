import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";

/** What's wrong with the workspace's billing, and how far it's gone. */
export const BillingStandingJson = z
  .object({
    problem: z.enum(["card_needed", "payment_failed", "fee_unpaid"]),
    /**
     * warning: everything works for now; locked: only billing works;
     * paused: also, new affiliate sales are held until the workspace pays.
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
    /** Our staff exempted this workspace from billing: it's never charged. */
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
        basis: z.enum(["affiliate_revenue", "total_revenue"]),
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
    /** Plans we charge after the month: this month's fee so far. */
    estimatedFee: z.union([MoneyJson, z.null()]),
    subscription: z.union([
      z.object({
        status: z.string(),
        currentPeriodEnd: z.iso.datetime().nullable(),
      }),
      z.null(),
    ]),
    /** Set while something's wrong with the workspace's billing. */
    standing: z.union([BillingStandingJson, z.null()]),
  })
  .openapi("Billing");
