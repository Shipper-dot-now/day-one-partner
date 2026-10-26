/**
 * The Cloudflare queue that wakes the worker: each message means "jobs are
 * due", nothing more; the jobs themselves stay in Postgres. Typed here,
 * rather than from Cloudflare's global types, so packages that also run on
 * Node don't take on Workers' globals.
 */
export type WakeQueue = {
  sendBatch(
    messages: Iterable<{ body: WakeMessage; delaySeconds?: number }>,
  ): Promise<unknown>;
};

export type WakeMessage = "jobs-due";

/** A batch takes 100 messages at most. */
const BATCH_LIMIT = 100;

/** Sends one wake-up per delay; nothing when there are none. */
export async function sendWakeups(
  queue: WakeQueue,
  delays: readonly number[],
): Promise<void> {
  for (let start = 0; start < delays.length; start += BATCH_LIMIT) {
    await queue.sendBatch(
      delays.slice(start, start + BATCH_LIMIT).map((delaySeconds) => ({
        body: "jobs-due" as const,
        delaySeconds,
      })),
    );
  }
}
