/**
 * Lets repeat reports from a site skip the database. The tracking script
 * reports from every visitor's browser, so without this each page view on a
 * customer's site could cost us queries, and keep the database awake.
 */
export type SightingGate = {
  /** Whether this workspace and host were recorded recently. */
  isFresh: (key: string) => Promise<boolean>;
  /** Notes that they were just recorded. */
  markFresh: (key: string) => Promise<void>;
};

/** The part of a Workers KV namespace the gate uses. */
export type SightingKv = {
  get: (key: string) => Promise<string | null>;
  put: (
    key: string,
    value: string,
    options: { expirationTtl: number },
  ) => Promise<void>;
};

/**
 * How long a recorded host counts as fresh: its lastSeenAt is refreshed once
 * a day at most. Well inside the 7 days after which "Check my setup" calls
 * the script stale.
 */
export const SIGHTING_FRESH_SECONDS = 24 * 60 * 60;

/**
 * A gate kept in Workers KV (the STATE namespace). A failing read or write
 * only means the report goes to the database as before.
 */
export function kvSightingGate(kv: SightingKv): SightingGate {
  const name = (key: string) => `seen:${key}`;
  return {
    isFresh: async (key) => {
      try {
        return (await kv.get(name(key))) !== null;
      } catch {
        return false;
      }
    },
    markFresh: async (key) => {
      try {
        await kv.put(name(key), "1", { expirationTtl: SIGHTING_FRESH_SECONDS });
      } catch {
        // Not marked: the next report is recorded again.
      }
    },
  };
}
