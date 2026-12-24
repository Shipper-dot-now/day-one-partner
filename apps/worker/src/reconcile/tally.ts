/** What a run compared and what it had to fill in, by kind. */
export type Tally = {
  checked: Record<string, number>;
  fixed: Record<string, number>;
  failure?: Error;
};

export const bump = (counts: Record<string, number>, kind: string) => {
  counts[kind] = (counts[kind] ?? 0) + 1;
};

/** Keep the first failure for the run, but finish independent checks.
 * Only catch outside money transactions so failed writes roll back. */
export async function attempt<T>(
  tally: Tally,
  check: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await check();
  } catch (error) {
    tally.failure ??= error instanceof Error ? error : new Error(String(error));
    return undefined;
  }
}
