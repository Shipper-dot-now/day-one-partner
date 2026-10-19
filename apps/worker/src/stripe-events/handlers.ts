import type { Executor, ProviderEvent } from "@dop/db";
import { revokeConnection } from "@dop/stripe";
import {
  attributeCheckout,
  attributeCustomer,
  attributeSubscription,
} from "../attribution/handlers.ts";

export type EventContext = {
  /** The open transaction the event is being processed in. */
  db: Executor;
  event: ProviderEvent;
  /**
   * The workspace the event's Stripe account is actively connected to; null
   * for unknown or disconnected accounts, whose events credit nothing.
   */
  workspaceId: string | null;
  now: Date;
};

export type EventHandler = (context: EventContext) => Promise<void>;

/**
 * Stripe event types the system acts on. Every other type is still stored
 * and marked processed, so its payload is there when a later phase needs it.
 */
export const stripeEventHandlers: Readonly<Record<string, EventHandler>> = {
  // Who referred a customer: a checkout carrying a click id, or a customer
  // or subscription the company created with our referral in its metadata.
  "checkout.session.completed": attributeCheckout,
  "customer.created": attributeCustomer,
  "customer.updated": attributeCustomer,
  "customer.subscription.created": attributeSubscription,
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
  });
}
