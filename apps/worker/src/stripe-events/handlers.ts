import type { Executor, ProviderEvent } from "@dop/db";
import { revokeConnection } from "@dop/stripe";

export type EventContext = {
  /** The open transaction the event is being processed in. */
  db: Executor;
  event: ProviderEvent;
  now: Date;
};

export type EventHandler = (context: EventContext) => Promise<void>;

/**
 * Stripe event types the system acts on. Every other type is still stored
 * and marked processed, so its payload is there when a later phase needs it;
 * Phase 2 adds payments, refunds and subscription changes here.
 */
export const stripeEventHandlers: Readonly<Record<string, EventHandler>> = {
  // An account uninstalled our app. Stripe sends both: the app-install event
  // (named apps.install.deleted from API version 2026-09-30) and the
  // long-standing account.application.deauthorized.
  "apps.install.deleted": revokeInstall,
  "account.application.deauthorized": revokeInstall,
};

async function revokeInstall({ db, event, now }: EventContext): Promise<void> {
  if (!event.providerAccountId) return;
  await revokeConnection(db, {
    stripeAccountId: event.providerAccountId,
    livemode: event.livemode,
    at: now,
  });
}
