import { billingReferenceOf } from "@dop/stripe";
import { z } from "zod";
import { earnPastInvoices } from "../commissions/handlers.ts";
import type { EventContext } from "../stripe-events/context.ts";
import { attributeSale, type SaleInput } from "./attribute-sale.ts";
import { promotionCodeIds } from "./promotion-code.ts";

// Only the fields attribution reads, which are stable across Stripe API
// versions: events fetched with a restricted key arrive in the account's
// own version, not ours.
const Metadata = z.record(z.string(), z.string()).nullish();
const id = z
  .union([z.string(), z.object({ id: z.string() })])
  .nullish()
  .transform((value) =>
    typeof value === "string" ? value : (value?.id ?? null),
  );

/** An event whose data.object is checked against `object`. */
const eventOf = <T extends z.ZodRawShape>(object: T) =>
  z.object({ data: z.object({ object: z.object(object) }) });

const CheckoutCompleted = eventOf({
  client_reference_id: z.string().nullish(),
  customer: id,
  payment_intent: id,
  metadata: Metadata,
  customer_details: z.object({ email: z.string().nullish() }).nullish(),
  customer_email: z.string().nullish(),
});

const CustomerChanged = eventOf({
  id: z.string(),
  metadata: Metadata,
  email: z.string().nullish(),
  description: z.string().nullish(),
});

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
  sale: Omit<SaleInput, "livemode" | "providerEventId" | "at">,
): Promise<void> {
  const outcome = await attributeSale(context.db, {
    ...sale,
    livemode: context.event.livemode,
    providerEventId: context.event.id,
    at: eventCreatedAt(context),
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
    promotion: promotionOf(context),
    email: session.customer_details?.email ?? session.customer_email ?? null,
    source: "checkout",
  });
}

/**
 * A customer the company created with metadata.dop_referral set, whose
 * email someone signed up with after clicking an affiliate's link, or
 * whom a billing tool such as Chargebee created for an imported sign-up.
 */
export async function attributeCustomer(context: EventContext): Promise<void> {
  const { event, workspaceId } = context;
  if (!workspaceId) return;
  const customer = CustomerChanged.parse(event.payload).data.object;
  await credit(context, {
    workspaceId,
    referral: customer.metadata?.dop_referral ?? null,
    stripeCustomerId: customer.id,
    stripePaymentIntentId: null,
    email: customer.email ?? null,
    billingReference: billingReferenceOf(customer.description),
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
    promotion: promotionOf(context),
  });
}

const PromotionEvent = z.object({
  created: z.number().int().optional(),
  data: z.object({ object: z.unknown() }),
});

/** When Stripe recorded the event; when we received it, if it doesn't say. */
function eventCreatedAt(context: EventContext): Date {
  const { created } = PromotionEvent.parse(context.event.payload);
  return created === undefined
    ? context.event.receivedAt
    : new Date(created * 1000);
}

function promotionOf(context: EventContext) {
  const event = PromotionEvent.parse(context.event.payload);
  return {
    stripeAccountId: context.event.providerAccountId,
    promotionCodeIds: [
      ...promotionCodeIds(event.data.object),
      ...(context.resolvedPromotionCodeIds ?? []),
    ],
    eventCreatedAt: eventCreatedAt(context),
  };
}

/**
 * Invoices can be the first event carrying a customer's promotion code, or
 * their email (a Chargebee-style invoice, say).
 */
export async function attributeInvoice(context: EventContext): Promise<void> {
  if (!context.workspaceId) return;
  const invoice = eventOf({
    customer: id,
    payment_intent: id,
    customer_email: z.string().nullish(),
  }).parse(context.event.payload).data.object;
  await credit(context, {
    workspaceId: context.workspaceId,
    referral: null,
    stripeCustomerId: invoice.customer,
    stripePaymentIntentId: invoice.payment_intent,
    source: "checkout",
    promotion: promotionOf(context),
    email: invoice.customer_email ?? null,
  });
}
