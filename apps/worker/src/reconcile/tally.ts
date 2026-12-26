import { mapLimited } from "@dop/migrations";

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

/**
 * Customers checked at once. Stripe answers one call at a time slowly
 * enough that a program with thousands of customers would outlast the 15
 * minutes Cloudflare gives a run; a few at once stays far below Stripe's
 * rate limit and within the six connections a run may have open.
 */
const CUSTOMERS_AT_ONCE = 4;

/** Checks each customer on its own: one's failure doesn't stop the rest. */
export async function eachCustomer<T extends { id: string | null }>(
  tally: Tally,
  rows: readonly T[],
  check: (row: T, customer: string) => Promise<void>,
): Promise<void> {
  await mapLimited(rows, CUSTOMERS_AT_ONCE, async (row) => {
    const customer = row.id;
    if (customer) await attempt(tally, () => check(row, customer));
  });
}
