type Money = { amount: string; currency: string };
type Balance = { owed: Money; pending: Money; held: Money };
const PARTS = ["owed", "pending", "held"] as const;

/** Imported balances added up per currency, in minor units. */
export function openingTotals(balances: readonly Balance[]) {
  const totals = new Map<string, Record<(typeof PARTS)[number], bigint>>();
  for (const balance of balances) {
    const { currency } = balance.owed;
    const total = totals.get(currency) ?? { owed: 0n, pending: 0n, held: 0n };
    for (const part of PARTS) total[part] += BigInt(balance[part].amount);
    totals.set(currency, total);
  }
  return [...totals].map(([currency, total]) => ({
    owed: { amount: total.owed.toString(), currency },
    pending: { amount: total.pending.toString(), currency },
    held: { amount: total.held.toString(), currency },
  }));
}
