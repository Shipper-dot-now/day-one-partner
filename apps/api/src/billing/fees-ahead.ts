import {
  type BillingTerms,
  freeStartEnds,
  isOverLimit,
  money,
} from "@dop/core";
import { billingCharges, billingStarts, type Database } from "@dop/db";
import { and, asc, eq, gt, isNotNull, isNull } from "drizzle-orm";

type Scope = { workspaceId: string; livemode: boolean; now: Date };

/** The next monthly fee its owner was emailed about, not yet charged. */
export async function upcomingFee(db: Database, input: Scope) {
  const [fee] = await db
    .select()
    .from(billingCharges)
    .where(
      and(
        eq(billingCharges.workspaceId, input.workspaceId),
        eq(billingCharges.livemode, input.livemode),
        eq(billingCharges.standalone, true),
        isNull(billingCharges.stripeInvoiceId),
        isNull(billingCharges.settledAt),
        isNotNull(billingCharges.noticedAt),
        gt(billingCharges.chargeFrom, input.now),
      ),
    )
    .orderBy(asc(billingCharges.month))
    .limit(1);
  if (!fee?.chargeFrom) return null;
  return {
    month: fee.month,
    amount: { amount: fee.amount.toString(), currency: "USD" },
    chargeFrom: fee.chargeFrom.toISOString(),
  };
}

/** Until when a company already over the limit when it joined is free. */
export async function freeStartEndsAt(
  db: Database,
  input: Scope & { terms: BillingTerms },
): Promise<string | null> {
  if (input.terms.basis !== "mrr") return null;
  const [start] = await db
    .select()
    .from(billingStarts)
    .where(
      and(
        eq(billingStarts.workspaceId, input.workspaceId),
        eq(billingStarts.livemode, input.livemode),
      ),
    );
  if (!start || !isOverLimit(input.terms.plan, money(start.mrr, "USD"))) {
    return null;
  }
  const ends = freeStartEnds(start.startedAt);
  return ends > input.now ? ends.toISOString() : null;
}
