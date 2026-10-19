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
