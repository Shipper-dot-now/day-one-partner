import { commissions, type Database } from "@dop/db";
import type { PaidInvoice, Stripe } from "@dop/stripe";
import { and, eq, inArray } from "drizzle-orm";
import { fetchInitialPaymentHistory } from "../commissions/fetch-initial-history.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";

/**
 * The invoices still to earn, and for an initial-rate program the verified
 * sale history earning them needs, fetched before any money transaction.
 * Invoices that already earned are left out: earning them again is a no-op,
 * and they need no Stripe history. Other programs make no extra calls.
 */
export async function invoicesToEarn(input: {
  db: Database;
  stripe: Stripe;
  scope: { workspaceId: string; livemode: boolean };
  customerId: string;
  initialRate: boolean;
  invoices: PaidInvoice[];
}): Promise<{
  invoices: PaidInvoice[];
  history: InitialPaymentHistory | undefined;
}> {
  const { db, scope, customerId } = input;
  if (!input.initialRate || input.invoices.length === 0) {
    return { invoices: input.invoices, history: undefined };
  }
  const earned = await db
    .select({ invoiceId: commissions.stripeInvoiceId })
    .from(commissions)
    .where(
      and(
        eq(commissions.workspaceId, scope.workspaceId),
        eq(commissions.livemode, scope.livemode),
        inArray(
          commissions.stripeInvoiceId,
          input.invoices.map((invoice) => invoice.invoiceId),
        ),
      ),
    );
  const done = new Set(earned.map((row) => row.invoiceId));
  const invoices = input.invoices.filter(
    (invoice) => !done.has(invoice.invoiceId),
  );
  if (invoices.length === 0) return { invoices, history: undefined };
  const history = await fetchInitialPaymentHistory({
    stripe: input.stripe,
    customerId,
    invoiceIds: invoices.map((invoice) => invoice.invoiceId),
    livemode: scope.livemode,
  });
  return { invoices, history };
}
