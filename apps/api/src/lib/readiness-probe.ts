/** A stalled database must not leave health requests or new probes piling up. */
export const READINESS_TIMEOUT_MS = 2_000;

/**
 * Checks the database, failing after READINESS_TIMEOUT_MS. With `share`,
 * requests arriving while a check runs wait for that one rather than
 * starting their own. On Cloudflare Workers sharing is off: each request
 * has its own connection, and a promise settled by another request's
 * connection can stall once that request ends.
 */
export function createReadinessProbe(
  checkDatabase: () => Promise<void>,
  { share = true }: { share?: boolean } = {},
) {
  let current: Promise<void> | undefined;
  return (): Promise<void> => {
    if (share && current !== undefined) return current;
    current = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Database readiness check timed out")),
        READINESS_TIMEOUT_MS,
      );
      // Keep sharing until cleanup settles; production uses a disposable database
      // probe with a shorter deadline that destroys its socket before settling.
      // Starting another query on each health request could exhaust the pool.
      Promise.resolve()
        .then(checkDatabase)
        .then(
          () => {
            clearTimeout(timer);
            current = undefined;
            resolve();
          },
          (error: Error) => {
            clearTimeout(timer);
            current = undefined;
            reject(error);
          },
        );
    });
    return current;
  };
}
