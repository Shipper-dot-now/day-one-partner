import { revokeConnection } from "@dop/stripe";
import {
  attributeCheckout,
  attributeCustomer,
  attributeInvoice,
  attributeSubscription,
} from "../attribution/handlers.ts";
import {
  onBillingToolPayment,
  onCheckoutPaid,
  onInvoicePaid,
  onInvoicePaymentPaid,
  onTakeBack,
} from "../commissions/handlers.ts";
import { recordCard } from "../commissions/shared-cards.ts";
import { paddleEventHandlers } from "../provider-events/paddle.ts";
import { polarEventHandlers } from "../provider-events/polar.ts";
import type { EventContext, EventHandler } from "./context.ts";

/** Runs several handlers for one event type, in order. */
const all =
  (...handlers: EventHandler[]): EventHandler =>
  async (context) => {
    for (const handler of handlers) await handler(context);
  };

/**
 * Stripe event types the system acts on. Every other type is still stored
 * and marked processed, so its payload is there when a later phase needs it.
 */
export const stripeEventHandlers: Readonly<Record<string, EventHandler>> = {
  // Who referred a customer: a checkout carrying a click id, or a customer
  // or subscription the company created with our referral in its metadata.
  // A checkout both credits its customer and, for one-off payments, earns.
  "checkout.session.completed": all(attributeCheckout, onCheckoutPaid),
  "checkout.session.async_payment_succeeded": all(
    attributeCheckout,
    onCheckoutPaid,
  ),
  "customer.created": attributeCustomer,
  "customer.updated": attributeCustomer,
  "customer.subscription.created": attributeSubscription,

  // What referred payments earn, and what refunds and disputes take back.
  "invoice.paid": all(attributeInvoice, onInvoicePaid),
  "invoice_payment.paid": onInvoicePaymentPaid,
  "refund.created": onTakeBack,
  "refund.updated": onTakeBack,
  "refund.failed": onTakeBack,
  "charge.dispute.funds_withdrawn": onTakeBack,
  "charge.dispute.funds_reinstated": onTakeBack,
  "charge.dispute.closed": onTakeBack,
  // Every payment, however it was billed, counts towards the workspace's
  // revenue (billing/total-revenue.ts): being handled is what gets them
  // recovered and the workspace's usage counted again. A payment a billing
  // tool such as Chargebee made through Stripe, with no Stripe invoice or
  // Checkout, also earns itself.
  // The card each charge was paid with, for the shared-card fraud check.
  "charge.succeeded": all(onBillingToolPayment, recordCard),
  "charge.captured": all(onBillingToolPayment, recordCard),
  // An account uninstalled our app. Stripe sends both: the app-install event
  // (named apps.install.deleted from API version 2026-09-30) and the
  // long-standing account.application.deauthorized.
  "apps.install.deleted": revokeInstall,
  "account.application.deauthorized": revokeInstall,
};

async function revokeInstall({ db, event, now }: EventContext): Promise<void> {
  if (!event.providerAccountId) return;
  await revokeConnection(db, {
    by: { stripeAccountId: event.providerAccountId },
    livemode: event.livemode,
    reason: "uninstalled",
    at: now,
    method: "app",
  });
}

/** The handlers for a stored event's provider. */
export function handlersFor(
  provider: string,
): Readonly<Record<string, EventHandler>> {
  if (provider === "paddle") return paddleEventHandlers;
  if (provider === "polar") return polarEventHandlers;
  return stripeEventHandlers;
}

export type { EventContext, EventHandler } from "./context.ts";
