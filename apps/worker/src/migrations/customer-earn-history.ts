import { type Database, type ImportedCustomer, programs } from "@dop/db";
import type { Stripe } from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import { fetchInitialPaymentHistory } from "../commissions/fetch-initial-history.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";
import { pendingCustomerPayments } from "./customer-earn.ts";

/**
 * For a program with an initial rate, the customer's verified Stripe sale
 * history covering the next catch-up batch, fetched before the money
 * transaction. Other programs make no Stripe calls.
 */
export async function customerEarnHistory(input: {
  db: Database;
  row: ImportedCustomer;
  stripe: () => Promise<Stripe>;
}): Promise<InitialPaymentHistory | undefined> {
  const { db, row } = input;
  const [program] = await db
    .select({ initial: programs.commissionInitialBasisPoints })
    .from(programs)
    .where(
      and(
        eq(programs.id, row.programId),
        eq(programs.workspaceId, row.workspaceId),
      ),
    );
  if (program?.initial == null) return undefined;
  const items = await pendingCustomerPayments(db, row);
  if (items.length === 0) return undefined;
  return fetchInitialPaymentHistory({
    stripe: await input.stripe(),
    customerId: row.stripeCustomerId,
    invoiceIds: items.flatMap((item) =>
      item.payment.invoiceId ? [item.payment.invoiceId] : [],
    ),
    livemode: row.livemode,
  });
}
