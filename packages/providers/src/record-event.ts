import {
  type PaymentProvider,
  providerEvents,
  type Transaction,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { sql } from "drizzle-orm";

/** One event from a Paddle or Polar account, as we store it. */
export type ProviderEventInput = {
  provider: PaymentProvider;
  /** Paddle's evt_… id, or Polar's webhook-id (catch-up makes its own). */
  eventId: string;
  type: string;
  /** The seller or organization the event belongs to. */
  accountId: string;
  /**
   * The workspace whose connection received it (its webhook URL, or the
   * catch-up for its connection): the only one it can ever credit.
   */
  workspaceId: string;
  livemode: boolean;
  /** The whole body, with the changed object under `data`. */
  payload: unknown;
};

/**
 * Stores a Paddle or Polar event exactly as received and queues its
 * processing in the same transaction, like Stripe's events (the same job
 * processes all of them). A repeat of the same event id for the same
 * workspace is a no-op; the same id reaching another workspace is its own
 * event there.
 * Returns whether the event was new.
 */
export async function recordProviderEvent(
  tx: Transaction,
  input: { boss: JobQueue; event: ProviderEventInput },
): Promise<boolean> {
  const { event } = input;
  const [row] = await tx
    .insert(providerEvents)
    .values({
      provider: event.provider,
      providerEventId: event.eventId,
      providerAccountId: event.accountId,
      workspaceId: event.workspaceId,
      livemode: event.livemode,
      type: event.type,
      payload: event.payload,
    })
    .onConflictDoNothing({
      target: [
        providerEvents.provider,
        providerEvents.workspaceId,
        providerEvents.providerEventId,
      ],
      where: sql`${providerEvents.provider} in ('paddle', 'polar')`,
    })
    .returning({ id: providerEvents.id });
  if (!row) return false;
  await input.boss.send(
    jobs.stripeEvent.name,
    { eventId: row.id },
    { db: transactionDb(tx) },
  );
  return true;
}
