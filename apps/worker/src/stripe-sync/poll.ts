/**
 * How often a restricted-key connection is fetched. Stripe has no push for
 * keys, so each fetch is a database visit: the pace follows the account.
 *
 * - While events are arriving (or the key was just connected) it is every
 *   minute, so commissions and the setup check follow a test purchase.
 * - After ACTIVE_WINDOW_MS without one it rests until the next quarter hour,
 *   the same minutes the other schedules already wake the database at
 *   (docs/jobs.md), so a quiet account adds no wake-ups of its own. The
 *   worst delay for the first event after a quiet spell is 16 minutes.
 */
export const ACTIVE_POLL_MS = 60_000;
export const ACTIVE_WINDOW_MS = 30 * 60_000;
export const QUIET_POLL_MS = 15 * 60_000;

/** When a connection should next be fetched, given its latest activity. */
export function nextPollAt(now: Date, lastActiveAt: Date): Date {
  if (now.getTime() - lastActiveAt.getTime() < ACTIVE_WINDOW_MS) {
    return new Date(now.getTime() + ACTIVE_POLL_MS);
  }
  // The next quarter hour at least a minute away.
  const earliest = now.getTime() + ACTIVE_POLL_MS;
  return new Date(Math.ceil(earliest / QUIET_POLL_MS) * QUIET_POLL_MS);
}
