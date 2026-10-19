import { z } from "zod";
import type { EventContext } from "../stripe-events/handlers.ts";
import { attributeSale } from "./attribute-sale.ts";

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

/** A checkout carrying a click id (client_reference_id) or our metadata. */
export async function attributeCheckout(context: EventContext): Promise<void> {
  const { db, event, workspaceId } = context;
  if (!workspaceId) return;
  const session = CheckoutCompleted.parse(event.payload).data.object;
  await attributeSale(db, {
    workspaceId,
    livemode: event.livemode,
    referral:
      session.client_reference_id ?? session.metadata?.dop_referral ?? null,
    stripeCustomerId: session.customer ?? null,
    stripePaymentIntentId: session.payment_intent ?? null,
    source: "checkout",
    providerEventId: event.id,
  });
}

/** A customer the company created with metadata.dop_referral set. */
export async function attributeCustomer(context: EventContext): Promise<void> {
  const { db, event, workspaceId } = context;
  if (!workspaceId) return;
  const customer = CustomerChanged.parse(event.payload).data.object;
  await attributeSale(db, {
    workspaceId,
    livemode: event.livemode,
    referral: customer.metadata?.dop_referral ?? null,
    stripeCustomerId: customer.id,
    stripePaymentIntentId: null,
    source: "customer_metadata",
    providerEventId: event.id,
  });
}

/** A subscription the company created with metadata.dop_referral set. */
export async function attributeSubscription(
  context: EventContext,
): Promise<void> {
  const { db, event, workspaceId } = context;
  if (!workspaceId) return;
  const subscription = SubscriptionCreated.parse(event.payload).data.object;
  await attributeSale(db, {
    workspaceId,
    livemode: event.livemode,
    referral: subscription.metadata?.dop_referral ?? null,
    stripeCustomerId: subscription.customer,
    stripePaymentIntentId: null,
    source: "subscription_metadata",
    providerEventId: event.id,
  });
}
