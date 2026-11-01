/** After this long without moving, an import is taking longer than usual. */
export const SLOW_AFTER_SECONDS = 180;

/** How long ago a running import last moved on, in words. */
export function lastActivity(idleSeconds: number) {
  if (idleSeconds < 10) return "just now";
  if (idleSeconds < 60) return `${idleSeconds} seconds ago`;
  const minutes = Math.floor(idleSeconds / 60);
  return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
}

/** Whole percent done; 100 only once everything is. */
export function percentDone({ done, total }: { done: number; total: number }) {
  if (total <= 0) return 0;
  if (done >= total) return 100;
  return Math.min(99, Math.floor((done / total) * 100));
}
