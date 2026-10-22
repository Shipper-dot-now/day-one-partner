import type { Schemas } from "@dop/api-client";
import { Card, CardContent } from "@/components/ui/card";
import { formatCount, formatRate } from "./format";

/** One number with its label and a line explaining it. */
export function Tile({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <Card size="sm">
      <CardContent className="space-y-1">
        <p className="text-muted-foreground text-sm">{label}</p>
        <p className="font-semibold text-3xl tabular-nums tracking-tight">
          {value}
        </p>
        <p className="text-muted-foreground text-xs">{hint}</p>
      </CardContent>
    </Card>
  );
}

/** Clicks, referred customers and conversion rate for the range. */
export function StatTiles({ totals }: { totals: Schemas["StatsTotals"] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Tile
        label="Clicks"
        value={formatCount(totals.clicks)}
        hint="Visits through referral links"
      />
      <Tile
        label="Referred customers"
        value={formatCount(totals.referredCustomers)}
        hint="Paying customers (and guest checkouts) credited to promoters"
      />
      <Tile
        label="Conversion rate"
        value={formatRate(totals.conversionRate)}
        hint="Referred customers per click"
      />
    </div>
  );
}
