import type Stripe from "stripe";

/**
 * What made a payment: a Stripe invoice, a Checkout Session, or neither,
 * as when a billing tool such as Chargebee charges cards through Stripe
 * and keeps its invoices to itself. Invoices and Checkout payments earn
 * through their own events; only the rest earn as payments.
 *
 * A payment can only be attached to an invoice before it succeeds, so by
 * the time it has taken money its invoice payment exists.
 */
export async function paymentOrigin(
  stripe: Stripe,
  paymentIntentId: string,
): Promise<
  | { made: "invoice"; invoiceId: string }
  | { made: "checkout" }
  | { made: "payment" }
> {
  const [invoices, checkouts] = await Promise.all([
    stripe.invoicePayments.list({
      payment: { type: "payment_intent", payment_intent: paymentIntentId },
      limit: 1,
    }),
    stripe.checkout.sessions.list({
      payment_intent: paymentIntentId,
      limit: 1,
    }),
  ]);
  const [paid] = invoices.data;
  if (paid) {
    const { invoice } = paid;
    return {
      made: "invoice",
      invoiceId: typeof invoice === "string" ? invoice : invoice.id,
    };
  }
  if (checkouts.data.length) return { made: "checkout" };
  return { made: "payment" };
}
