import { type Database, type ImportedCustomer, programs } from "@dop/db";
import type { Stripe } from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import { earnsInitialRate } from "../commissions/affiliate-rule.ts";
import { fetchInitialPaymentHistory } from "../commissions/fetch-initial-history.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";
import { pendingCustomerPayments } from "./customer-earn.ts";

/**
 * When the customer's affiliate earns under an initial rate (their custom
 * rate's, else their program's), the customer's verified Stripe sale history
 * covering the next catch-up batch, fetched before the money transaction.
 * Other customers make no Stripe calls.
 */
export async function customerEarnHistory(input: {
  db: Database;
  row: ImportedCustomer;
  stripe: () => Promise<Stripe>;
}): Promise<InitialPaymentHistory | undefined> {
  const { db, row } = input;
  if (!(await usesInitialRate(db, row))) return undefined;
  const items = await pendingCustomerPayments(db, row);
  if (items.length === 0) return undefined;
  return fetchInitialPaymentHistory({
    scope: { db, workspaceId: row.workspaceId, livemode: row.livemode },
    stripe: await input.stripe(),
    customerId: row.stripeCustomerId,
    invoiceIds: items.flatMap((item) =>
      item.payment.invoiceId ? [item.payment.invoiceId] : [],
    ),
    livemode: row.livemode,
  });
}

/** The customer's affiliate's rule, or their program's while unassigned. */
async function usesInitialRate(db: Database, row: ImportedCustomer) {
  if (row.affiliateId)
    return earnsInitialRate(db, {
      workspaceId: row.workspaceId,
      affiliateId: row.affiliateId,
    });
  const [program] = await db
    .select({ initial: programs.commissionInitialBasisPoints })
    .from(programs)
    .where(
      and(
        eq(programs.id, row.programId),
        eq(programs.workspaceId, row.workspaceId),
      ),
    );
  return program?.initial != null;
}
