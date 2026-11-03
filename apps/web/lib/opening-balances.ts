type Money = { amount: string; currency: string };
type Balance = { owed: Money; held: Money };

/** Imported balances added up per currency, in minor units. */
export function openingTotals(balances: readonly Balance[]) {
  const totals = new Map<string, { owed: bigint; held: bigint }>();
  for (const { owed, held } of balances) {
    const total = totals.get(owed.currency) ?? { owed: 0n, held: 0n };
    total.owed += BigInt(owed.amount);
    total.held += BigInt(held.amount);
    totals.set(owed.currency, total);
  }
  return [...totals].map(([currency, total]) => ({
    owed: { amount: total.owed.toString(), currency },
    held: { amount: total.held.toString(), currency },
  }));
}
