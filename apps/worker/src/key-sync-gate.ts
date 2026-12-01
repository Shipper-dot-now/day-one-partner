import type { Logger } from "@dop/logger";

/** Holds when the restricted-key connections next need the database. */
export const KEY_SYNC_WAKE = "key-sync-wake";

/** The most a note is trusted: past it the database is asked again. */
const MAX_REST_SECONDS = 15 * 60;
/** Cloudflare KV refuses a shorter lifetime. */
const MIN_TTL_SECONDS = 60;

/** The part of a KV namespace used here. */
export type StateStore = {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ): Promise<void>;
};

/**
 * Notes that no connection needs fetching before `until`, so the minutely
 * check can leave the database alone. The note expires on its own, and a
 * failure to write it only means the next minutes use the database.
 */
export function keySyncRest(
  state: StateStore,
  logger: Logger,
  now: () => Date = () => new Date(),
): (until: Date) => Promise<void> {
  return async (until) => {
    const seconds = Math.ceil((until.getTime() - now().getTime()) / 1000);
    const expirationTtl = Math.min(
      MAX_REST_SECONDS,
      Math.max(MIN_TTL_SECONDS, seconds),
    );
    try {
      await state.put(KEY_SYNC_WAKE, String(until.getTime()), {
        expirationTtl,
      });
    } catch (error) {
      logger.warn({ err: error }, "noting the key sync time failed");
    }
  };
}

/**
 * Whether the minutely check can skip the database at `at`: only when a
 * note says nothing is due yet. A missing, unreadable or past note, or a
 * KV failure, all mean "go and look".
 */
export async function keySyncResting(
  state: StateStore,
  at: Date,
): Promise<boolean> {
  try {
    const note = await state.get(KEY_SYNC_WAKE);
    if (note === null) return false;
    const until = Number(note);
    return Number.isFinite(until) && until > at.getTime();
  } catch {
    return false;
  }
}
