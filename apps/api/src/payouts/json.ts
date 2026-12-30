import { PAYOUT_METHODS, PROFILE_METHODS } from "@dop/db";
import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";

/** Where a promoter wants to be paid. */
export const PayoutProfileJson = z
  .object({
    method: z.enum(PROFILE_METHODS),
    /** The PayPal or Wise account's email address. */
    email: z.email().max(254),
    /** The name on that account. */
    accountName: z.string().trim().min(1).max(100),
  })
  .openapi("PayoutProfile");

/** A company the affiliate promotes, and what it can use to pay them. */
export const PayoutCompanyJson = z
  .object({
    workspaceId: z.string(),
    companyName: z.string(),
    /** Whether it can see the payout details the affiliate entered. */
    shared: z.boolean(),
    /** Where its old affiliate platform paid them, used until they share. */
    imported: z.union([PayoutProfileJson, z.null()]),
  })
  .openapi("PayoutCompany");

const AffiliateRef = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
});

/** One promoter's balance in one currency, and whether it can be paid. */
export const PayableJson = z
  .object({
    affiliate: AffiliateRef,
    /** The program it was earned in: one person can be in several. */
    program: z.object({ id: z.uuid(), name: z.string() }),
    /** Owed now, in this currency. */
    due: MoneyJson,
    // Unions, not .nullable(): that would mark the shared schemas themselves
    // as nullable.
    /** Already in a payout not yet marked paid or cancelled. */
    inPayout: z.union([MoneyJson, z.null()]),
    /** Null until the promoter says where to be paid. */
    profile: z.union([PayoutProfileJson, z.null()]),
    /**
     * The program's minimum payout while this balance is below it: it isn't
     * put in a payout until it reaches it. Null otherwise.
     */
    belowMinimum: z.union([MoneyJson, z.null()]),
    /**
     * Another affiliate paid to the same PayPal or Wise account, by name:
     * usually one person with two accounts. Null when there's none.
     */
    sharesAccountWith: z.string().nullable(),
    /**
     * Paid through managed payouts instead of their PayPal or Wise: the
     * company turned them on and the promoter is set up there.
     */
    managed: z.boolean(),
  })
  .openapi("Payable");

export const PayoutJson = z
  .object({
    id: z.uuid(),
    affiliate: AffiliateRef,
    amount: MoneyJson,
    method: z.enum(PAYOUT_METHODS),
    recipientEmail: z.string(),
    recipientName: z.string(),
    status: z.enum(["pending", "paid", "cancelled", "returned"]),
    paidAt: z.iso.datetime().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    returnedAt: z.iso.datetime().nullable(),
    /** Sent through the company's connected account (null: paid by hand). */
    sentVia: z.enum(PAYOUT_METHODS).nullable(),
    /** When the provider accepted it; null while it's still being sent. */
    sentAt: z.iso.datetime().nullable(),
    /** The provider's own latest status for it, e.g. PayPal's UNCLAIMED. */
    providerStatus: z.string().nullable(),
    /** Why the provider didn't send it, or sent it back. */
    providerError: z.string().nullable(),
  })
  .openapi("Payout");

export const PayoutBatchJson = z
  .object({
    id: z.uuid(),
    createdAt: z.iso.datetime(),
    createdBy: z.string().nullable(),
    /** open while any payout in it is still pending. */
    status: z.enum(["open", "done"]),
    /** One export file per currency. */
    currencies: z.array(z.string()),
    payouts: z.array(PayoutJson),
  })
  .openapi("PayoutBatch");

/** A payment a promoter received, for their own records. */
export const ReceivedPayoutJson = z
  .object({
    id: z.uuid(),
    companyName: z.string(),
    amount: MoneyJson,
    method: z.enum(PAYOUT_METHODS),
    paidAt: z.iso.datetime(),
  })
  .openapi("ReceivedPayout");
