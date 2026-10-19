/** A stalled database must not leave health requests or new probes piling up. */
export const READINESS_TIMEOUT_MS = 2_000;

export function createReadinessProbe(checkDatabase: () => Promise<void>) {
  let current: Promise<void> | undefined;
  return (): Promise<void> => {
    if (current !== undefined) return current;
    current = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Database readiness check timed out")),
        READINESS_TIMEOUT_MS,
      );
      // Keep sharing a timed-out attempt until its database query settles.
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
