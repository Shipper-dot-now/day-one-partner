import { providerEvents, type Transaction } from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import type Stripe from "stripe";

/**
 * Stores a Stripe event exactly as received and queues its processing in
 * the same transaction. However it arrived (webhook or fetched with a
 * restricted key), a repeat of the same event id is a no-op. Returns
 * whether the event was new.
 */
export async function recordStripeEvent(
  tx: Transaction,
  input: {
    boss: JobQueue;
    event: Stripe.Event;
    /** The account the event belongs to: event.account on Connect events. */
    stripeAccountId: string | null;
  },
): Promise<boolean> {
  const { event } = input;
  const [row] = await tx
    .insert(providerEvents)
    .values({
      provider: "stripe",
      providerEventId: event.id,
      providerAccountId: input.stripeAccountId,
      livemode: event.livemode,
      type: event.type,
      payload: event,
    })
    .onConflictDoNothing()
    .returning({ id: providerEvents.id });
  if (!row) return false;
  await input.boss.send(
    jobs.stripeEvent.name,
    { eventId: row.id },
    { db: transactionDb(tx) },
  );
  return true;
}

/**
 * Stores an event from our own Stripe account (workspaces' subscriptions to
 * us) and queues its processing, like recordStripeEvent. Kept apart from
 * the connected accounts' events, which commissions are made from.
 */
export async function recordBillingEvent(
  tx: Transaction,
  input: { boss: JobQueue; event: Stripe.Event },
): Promise<boolean> {
  const { event } = input;
  const [row] = await tx
    .insert(providerEvents)
    .values({
      provider: "stripe_billing",
      providerEventId: event.id,
      providerAccountId: null,
      livemode: event.livemode,
      type: event.type,
      payload: event,
    })
    .onConflictDoNothing()
    .returning({ id: providerEvents.id });
  if (!row) return false;
  await input.boss.send(
    jobs.billingEvent.name,
    { eventId: row.id },
    { db: transactionDb(tx) },
  );
  return true;
}
