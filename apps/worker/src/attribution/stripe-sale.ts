import type { ProviderEvent } from "@dop/db";
import { billingReferenceOf } from "@dop/stripe";
import { z } from "zod";
import { eventTime } from "../stripe-events/event-time.ts";
import type { SaleInput } from "./attribute-sale.ts";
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

const InvoicePaid = eventOf({
  customer: id,
  payment_intent: id,
  customer_email: z.string().nullish(),
});

type Read = Pick<
  SaleInput,
  | "referral"
  | "stripeCustomerId"
  | "stripePaymentIntentId"
  | "source"
  | "email"
  | "billingReference"
> & { promotion: boolean };

/** A checkout carrying a click id (client_reference_id) or our metadata. */
function readCheckout(payload: unknown): Read {
  const session = CheckoutCompleted.parse(payload).data.object;
  return {
    referral:
      session.client_reference_id ?? session.metadata?.dop_referral ?? null,
    stripeCustomerId: session.customer,
    stripePaymentIntentId: session.payment_intent,
    email: session.customer_details?.email ?? session.customer_email ?? null,
    source: "checkout",
    promotion: true,
  };
}

/**
 * A customer the company created with metadata.dop_referral set, whose
 * email someone signed up with after clicking an affiliate's link, or
 * whom a billing tool such as Chargebee created for an imported sign-up.
 */
function readCustomer(payload: unknown): Read {
  const customer = CustomerChanged.parse(payload).data.object;
  return {
    referral: customer.metadata?.dop_referral ?? null,
    stripeCustomerId: customer.id,
    stripePaymentIntentId: null,
    email: customer.email ?? null,
    billingReference: billingReferenceOf(customer.description),
    source: "customer_metadata",
    promotion: false,
  };
}

/** A subscription the company created with metadata.dop_referral set. */
function readSubscription(payload: unknown): Read {
  const subscription = SubscriptionCreated.parse(payload).data.object;
  return {
    referral: subscription.metadata?.dop_referral ?? null,
    stripeCustomerId: subscription.customer,
    stripePaymentIntentId: null,
    source: "subscription_metadata",
    promotion: true,
  };
}

/**
 * Invoices can be the first event carrying a customer's promotion code, or
 * their email (a Chargebee-style invoice, say).
 */
function readInvoice(payload: unknown): Read {
  const invoice = InvoicePaid.parse(payload).data.object;
  return {
    referral: null,
    stripeCustomerId: invoice.customer,
    stripePaymentIntentId: invoice.payment_intent,
    email: invoice.customer_email ?? null,
    source: "checkout",
    promotion: true,
  };
}

const READERS: Readonly<Record<string, (payload: unknown) => Read>> = {
  "checkout.session.completed": readCheckout,
  "checkout.session.async_payment_succeeded": readCheckout,
  "customer.created": readCustomer,
  "customer.updated": readCustomer,
  "customer.subscription.created": readSubscription,
  "invoice.paid": readInvoice,
};

/**
 * What a Stripe event says about who referred its customer; null for an
 * event that never credits anyone. Both the crediting itself and the
 * lookups made before it (see resolve-sale-history.ts) read it here, so
 * they can't come to different affiliates.
 */
export function stripeSale(input: {
  event: ProviderEvent;
  workspaceId: string;
  resolvedPromotionCodeIds: string[];
}): SaleInput | null {
  const { event } = input;
  const reader = READERS[event.type];
  if (!reader) return null;
  const { promotion, ...sale } = reader(event.payload);
  // When Stripe recorded the event; when we received it, if it doesn't say.
  const at = eventTime(event.payload) ?? event.receivedAt;
  return {
    ...sale,
    workspaceId: input.workspaceId,
    livemode: event.livemode,
    providerEventId: event.id,
    at,
    ...(promotion && {
      promotion: {
        stripeAccountId: event.providerAccountId,
        promotionCodeIds: [
          ...promotionCodeIds(ObjectOf.parse(event.payload).data.object),
          ...input.resolvedPromotionCodeIds,
        ],
        eventCreatedAt: at,
      },
    }),
  };
}

const ObjectOf = z.object({ data: z.object({ object: z.unknown() }) });
