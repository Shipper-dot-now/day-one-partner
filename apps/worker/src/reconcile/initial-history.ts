import { commissions, type Database } from "@dop/db";
import type { PaidInvoice, Stripe } from "@dop/stripe";
import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  fetchInitialPaymentHistory,
  salesForInvoice,
} from "../commissions/fetch-initial-history.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";
import { stripeExclusions } from "../commissions/payment-order.ts";
import { attempt, type Tally } from "./tally.ts";

/**
 * The invoices still to earn, and for an initial-rate program the verified
 * sale history earning them needs, fetched before any money transaction.
 * Already earned invoices still replay stored movements, but require no
 * fresh Stripe history. Other programs make no extra calls.
 */
export async function invoicesToEarn(input: {
  db: Database;
  tally: Tally;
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
        isNull(commissions.reassignedAt),
        eq(commissions.workspaceId, scope.workspaceId),
        eq(commissions.livemode, scope.livemode),
        inArray(
          commissions.stripeInvoiceId,
          input.invoices.map((invoice) => invoice.invoiceId),
        ),
      ),
    );
  const done = new Set(earned.map((row) => row.invoiceId));
  const excluded = await stripeExclusions(
    db,
    scope,
    customerId,
    input.invoices.map((i) => `invoice:${i.invoiceId}`),
  );
  const invoices = input.invoices.filter(
    (invoice) =>
      !done.has(invoice.invoiceId) &&
      !excluded.has(`invoice:${invoice.invoiceId}`),
  );
  if (invoices.length === 0)
    return { invoices: input.invoices, history: undefined };
  const history = await attempt(input.tally, () =>
    fetchInitialPaymentHistory({
      scope: { db, ...scope },
      stripe: input.stripe,
      customerId,
      invoiceIds: [],
      livemode: scope.livemode,
    }),
  );
  const unresolved = new Set<string>();
  for (const { invoiceId } of invoices) {
    const ids =
      history &&
      (await attempt(input.tally, () =>
        salesForInvoice(input.stripe, invoiceId, history.sales),
      ));
    if (history && ids) history.invoiceSales[invoiceId] = ids;
    else unresolved.add(invoiceId);
  }
  return {
    invoices: input.invoices.filter(
      (invoice) => !unresolved.has(invoice.invoiceId),
    ),
    history,
  };
}
