import {
  type Database,
  invoicePayments,
  type ProviderEvent,
  referrals,
  stripeConnections,
} from "@dop/db";
import { paymentOrigin, readCapturedCharge, type Stripe } from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

/** Events for a payment that took money, however it was billed. */
export const PAYMENT_EVENTS = new Set(["charge.succeeded", "charge.captured"]);

const Event = z.object({ data: z.object({ object: z.unknown() }) });

/**
 * Whether the event's payment was made by a billing tool charging through
 * Stripe (Chargebee, say), outside Stripe's invoices and Checkout, for a
 * referred customer: then the payment itself earns. Worked out before the
 * event's transaction, as it may ask Stripe; only referred customers'
 * payments are looked up.
 */
export async function resolveBillingToolPayment(input: {
  db: Database;
  event: ProviderEvent;
  stripeFor?: ((connectionId: string) => Promise<Stripe>) | undefined;
}): Promise<boolean> {
  const { db, event } = input;
  if (!PAYMENT_EVENTS.has(event.type) || !event.providerAccountId) return false;
  const charge = readCapturedCharge(Event.parse(event.payload).data.object);
  if (!charge?.paymentIntentId || !charge.customerId || charge.invoiceId)
    return false;
  const [owner] = await db
    .select({
      connectionId: stripeConnections.id,
      workspaceId: stripeConnections.workspaceId,
    })
    .from(stripeConnections)
    .innerJoin(
      referrals,
      and(
        eq(referrals.workspaceId, stripeConnections.workspaceId),
        eq(referrals.livemode, event.livemode),
        eq(referrals.stripeCustomerId, charge.customerId),
      ),
    )
    .where(
      and(
        eq(stripeConnections.stripeAccountId, event.providerAccountId),
        eq(stripeConnections.livemode, event.livemode),
        eq(stripeConnections.status, "active"),
      ),
    )
    .limit(1);
  if (!owner) return false;
  const [invoiced] = await db
    .select({ invoiceId: invoicePayments.stripeInvoiceId })
    .from(invoicePayments)
    .where(
      and(
        eq(invoicePayments.workspaceId, owner.workspaceId),
        eq(invoicePayments.livemode, event.livemode),
        eq(invoicePayments.stripePaymentIntentId, charge.paymentIntentId),
      ),
    )
    .limit(1);
  if (invoiced) return false;
  if (!input.stripeFor)
    throw new Error(
      "Stripe access is required to tell a billing tool's payment from an invoice's",
    );
  const stripe = await input.stripeFor(owner.connectionId);
  const origin = await paymentOrigin(stripe, charge.paymentIntentId);
  return origin.made === "payment";
}
