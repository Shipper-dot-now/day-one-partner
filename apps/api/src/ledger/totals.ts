import type { Balance } from "@dop/db";

/** Balances added up per currency, as the API shows totals. */
export function totalsByCurrency(balances: Balance[]) {
  const totals = new Map<string, Omit<Balance, "affiliateId">>();
  for (const balance of balances) {
    const total = totals.get(balance.currency) ?? {
      currency: balance.currency,
      pending: 0n,
      held: 0n,
      due: 0n,
      paid: 0n,
    };
    total.pending += balance.pending;
    total.held += balance.held;
    total.due += balance.due;
    total.paid += balance.paid;
    totals.set(balance.currency, total);
  }
  return [...totals.values()]
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map((total) => ({
      currency: total.currency,
      pending: total.pending.toString(),
      due: total.due.toString(),
      held: total.held.toString(),
      paid: total.paid.toString(),
    }));
}
