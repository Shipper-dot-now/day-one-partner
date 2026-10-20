import { z } from "zod";
import { earnPastInvoices } from "../commissions/handlers.ts";
import type { EventContext } from "../stripe-events/context.ts";
import { attributeSale, type SaleInput } from "./attribute-sale.ts";

// Only the fields attribution reads, which are stable across Stripe API
// versions: events fetched with a restricted key arrive in the account's
// own version, not ours.
const Metadata = z.record(z.string(), z.string()).nullish();
const id = z.string().nullish();

/** An event whose data.object is checked against `object`. */
const eventOf = <T extends z.ZodRawShape>(object: T) =>
  z.object({ data: z.object({ object: z.object(object) }) });

const CheckoutCompleted = eventOf({
  client_reference_id: z.string().nullish(),
  customer: id,
  payment_intent: id,
  metadata: Metadata,
});

const CustomerChanged = eventOf({ id: z.string(), metadata: Metadata });

const SubscriptionCreated = eventOf({
  customer: z.string(),
  metadata: Metadata,
});

/**
 * Credits the sale and, when that creates a new referral, earns on any of
 * the customer's invoices that arrived before it.
 */
async function credit(
  context: EventContext,
  sale: Omit<SaleInput, "livemode" | "providerEventId">,
): Promise<void> {
  const outcome = await attributeSale(context.db, {
    ...sale,
    livemode: context.event.livemode,
    providerEventId: context.event.id,
  });
  if (outcome === "attributed" && sale.stripeCustomerId) {
    await earnPastInvoices(context, sale.stripeCustomerId);
  }
}

/** A checkout carrying a click id (client_reference_id) or our metadata. */
export async function attributeCheckout(context: EventContext): Promise<void> {
  const { event, workspaceId } = context;
  if (!workspaceId) return;
  const session = CheckoutCompleted.parse(event.payload).data.object;
  await credit(context, {
    workspaceId,
    referral:
      session.client_reference_id ?? session.metadata?.dop_referral ?? null,
    stripeCustomerId: session.customer ?? null,
    stripePaymentIntentId: session.payment_intent ?? null,
    source: "checkout",
  });
}

/** A customer the company created with metadata.dop_referral set. */
export async function attributeCustomer(context: EventContext): Promise<void> {
  const { event, workspaceId } = context;
  if (!workspaceId) return;
  const customer = CustomerChanged.parse(event.payload).data.object;
  await credit(context, {
    workspaceId,
    referral: customer.metadata?.dop_referral ?? null,
    stripeCustomerId: customer.id,
    stripePaymentIntentId: null,
    source: "customer_metadata",
  });
}

/** A subscription the company created with metadata.dop_referral set. */
export async function attributeSubscription(
  context: EventContext,
): Promise<void> {
  const { event, workspaceId } = context;
  if (!workspaceId) return;
  const subscription = SubscriptionCreated.parse(event.payload).data.object;
  await credit(context, {
    workspaceId,
    referral: subscription.metadata?.dop_referral ?? null,
    stripeCustomerId: subscription.customer,
    stripePaymentIntentId: null,
    source: "subscription_metadata",
  });
}
