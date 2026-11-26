import type { PaddleClient, ProviderEventInput } from "@dop/providers";

/** Pages read per catch-up; more waits for the next run. */
const MAX_PAGES = 50;

export type SyncInput = {
  from: Date;
  accountId: string;
  workspaceId: string;
  livemode: boolean;
  record: (event: ProviderEventInput) => Promise<boolean>;
};

/** How far one catch-up got: null when it read everything up to now. */
export type SyncOutcome = { stored: number; through: Date | null };

/**
 * Stores the Paddle events we act on that happened since `from`, oldest
 * first, from Paddle's event stream (kept 90 days). They're the same
 * events, ids included, as the webhook delivers, so anything already
 * stored is skipped.
 */
export async function syncPaddle(
  client: PaddleClient,
  input: SyncInput,
): Promise<SyncOutcome> {
  let after: string | undefined;
  let stored = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const { events, hasMore } = await client.events({
      from: input.from,
      after,
    });
    for (const event of events) {
      const isNew = await input.record({
        provider: "paddle",
        eventId: event.event_id,
        type: event.event_type,
        accountId: input.accountId,
        workspaceId: input.workspaceId,
        livemode: input.livemode,
        payload: event,
      });
      if (isNew) stored += 1;
    }
    const last = events.at(-1);
    if (!hasMore || !last) return { stored, through: null };
    after = last.event_id;
    if (page === MAX_PAGES - 1)
      return { stored, through: new Date(last.occurred_at) };
  }
  return { stored, through: null };
}
