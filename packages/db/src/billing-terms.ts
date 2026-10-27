import {
  type BillingMonth,
  type BillingPlan,
  type BillingTerms,
  type BillingTermsVersion,
  money,
  termsForMonth,
} from "@dop/core";
import { desc, eq } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { type BillingTermsRow, billingTerms } from "./schema/billing.ts";

function planOf(row: BillingTermsRow): BillingPlan {
  const freeUpTo = money(row.freeUpTo, "USD");
  if (row.model === "flat") return { model: "flat", freeUpTo };
  if (row.model === "monthly_fee") {
    if (row.monthlyFee === null) {
      throw new Error(`Billing terms ${row.id} have no monthly fee`);
    }
    return {
      model: "monthly_fee",
      freeUpTo,
      fee: money(row.monthlyFee, "USD"),
    };
  }
  if (row.rateBasisPoints === null) {
    throw new Error(`Billing terms ${row.id} have no rate`);
  }
  return { model: "percentage", freeUpTo, basisPoints: row.rateBasisPoints };
}

/** A saved row as core's terms, with when and from when it applies. */
export function termsVersionOf(row: BillingTermsRow): BillingTermsVersion {
  return {
    plan: planOf(row),
    basis: row.basis,
    priceId: row.priceId,
    startsMonth: row.startsMonth as BillingMonth,
    createdAt: row.createdAt,
  };
}

/** Every saved version of the terms for our account's mode, newest first. */
export async function billingTermsRows(
  db: Executor,
  livemode: boolean,
): Promise<BillingTermsRow[]> {
  return await db
    .select()
    .from(billingTerms)
    .where(eq(billingTerms.livemode, livemode))
    .orderBy(desc(billingTerms.createdAt));
}

/**
 * The terms a month is billed on: the saved terms in force then, else the
 * install's defaults from its env (null when billing is off).
 */
export async function billingTermsFor(
  db: Executor,
  input: {
    livemode: boolean;
    month: BillingMonth;
    defaults: BillingTerms | null;
  },
): Promise<BillingTerms | null> {
  const rows = await billingTermsRows(db, input.livemode);
  return termsForMonth(rows.map(termsVersionOf), input.month, input.defaults);
}
