import { commissions, invoicePayments } from "@dop/db";
import {
  type CapturedCharge,
  paymentOrigin,
  readCapturedCharge,
} from "@dop/stripe";
import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  chargePayment,
  earnCommission,
  type Payment,
} from "../commissions/earn.ts";
import { fetchInitialPaymentHistory } from "../commissions/fetch-initial-history.ts";
import { bump, referredCustomers, type Scope, type Tally } from "./checks.ts";

/**
 * Payments a billing tool such as Chargebee made through Stripe for
 * referred customers, outside Stripe's invoices and Checkout, that should
 * have earned. Also earns the ones whose event came before the customer
 * was credited, or while their import was still being activated.
 */
export async function checkBillingToolPayments(scope: Scope, tally: Tally) {
  for (const row of await referredCustomers(scope)) {
    if (!row.id) continue;
    const payments = await paymentsToEarn(scope, tally, row.id);
    if (!payments.length) continue;
    const history =
      row.initialBasisPoints === null
        ? undefined
        : await fetchInitialPaymentHistory({
            stripe: scope.stripe,
            customerId: row.id,
            invoiceIds: [],
            livemode: scope.livemode,
          });
    for (const payment of payments) {
      const outcome = await scope.db.transaction((tx) =>
        earnCommission(tx, {
          workspaceId: scope.workspaceId,
          livemode: scope.livemode,
          payment,
          providerEventId: null,
          hashIp: scope.hashIp,
          initialPaymentHistory: history,
          recheck: true,
        }),
      );
      if (outcome === "earned") bump(tally.fixed, "commissions");
    }
  }
}

/**
 * The customer's billing-tool payments still to earn, oldest first, so a
 * first-payment rule pays on the real first one.
 */
async function paymentsToEarn(scope: Scope, tally: Tally, customerId: string) {
  const payments: Payment[] = [];
  for (const charge of await unearnedCharges(scope, customerId)) {
    bump(tally.checked, "payments");
    const origin = await paymentOrigin(scope.stripe, charge.paymentIntentId);
    if (origin.made === "payment") payments.push(chargePayment(charge));
    // Remembered, so tomorrow's check needn't ask again.
    if (origin.made === "invoice")
      await scope.db
        .insert(invoicePayments)
        .values({
          workspaceId: scope.workspaceId,
          livemode: scope.livemode,
          stripePaymentIntentId: charge.paymentIntentId,
          stripeInvoiceId: origin.invoiceId,
        })
        .onConflictDoNothing();
  }
  return payments.sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
}

type Unearned = CapturedCharge & { paymentIntentId: string };

/**
 * The customer's recent captured payments with no commission yet, leaving
 * out those already known to have paid an invoice, so Stripe is asked
 * about as few as possible.
 */
async function unearnedCharges(
  scope: Scope,
  customerId: string,
): Promise<Unearned[]> {
  const charges: Unearned[] = [];
  for await (const raw of scope.stripe.charges.list({
    customer: customerId,
    created: { gte: scope.since },
    limit: 100,
  })) {
    const charge = readCapturedCharge(raw);
    if (charge?.paymentIntentId && !charge.invoiceId)
      charges.push({ ...charge, paymentIntentId: charge.paymentIntentId });
  }
  if (!charges.length) return [];
  const ids = charges.map((charge) => charge.paymentIntentId);
  const [earned, invoiced] = await Promise.all([
    scope.db
      .select({ id: commissions.stripePaymentIntentId })
      .from(commissions)
      .where(
        and(
          eq(commissions.workspaceId, scope.workspaceId),
          eq(commissions.livemode, scope.livemode),
          isNull(commissions.stripeInvoiceId),
          inArray(commissions.stripePaymentIntentId, ids),
        ),
      ),
    scope.db
      .select({ id: invoicePayments.stripePaymentIntentId })
      .from(invoicePayments)
      .where(
        and(
          eq(invoicePayments.workspaceId, scope.workspaceId),
          eq(invoicePayments.livemode, scope.livemode),
          inArray(invoicePayments.stripePaymentIntentId, ids),
        ),
      ),
  ]);
  const known = new Set([...earned, ...invoiced].map((row) => row.id));
  return charges.filter((charge) => !known.has(charge.paymentIntentId));
}
