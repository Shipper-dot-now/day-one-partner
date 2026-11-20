import type { Schemas } from "@dop/api-client";
import { formatMoney } from "@/lib/money";
import { Tile } from "./stat-tiles";

/** "$1,200.00 · €300.00", or a dash when there's nothing yet. */
function amounts(totals: Schemas["Money"][]): string {
  return totals.length > 0 ? totals.map(formatMoney).join(" · ") : "—";
}

/** What referred customers paid and what affiliates earned, in the range. */
export function MoneyTiles({ money }: { money: Schemas["StatsMoney"] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Tile
        label="Referred sales"
        value={amounts(money.sales)}
        hint="Payments that earned a commission, excluding tax, before refunds"
      />
      <Tile
        label="Commissions"
        value={amounts(money.commissions)}
        hint="What affiliates earned on those payments, refunds taken off"
      />
    </div>
  );
}
