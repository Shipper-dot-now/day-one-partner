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

/** The tiles' words, for the company or for an affiliate looking at their own. */
const wording = {
  company: {
    clicks: "Visits through referral links",
    customers: "Referred customers",
    customersHint:
      "Paying customers (and guest checkouts) credited to affiliates",
    rate: "Referred customers per click",
  },
  promoter: {
    clicks: "People who opened your link",
    customers: "Customers who paid",
    customersHint: "Customers credited to you",
    rate: "Customers who paid, per click",
  },
};

/** Clicks, referred customers and conversion rate for the range. */
export function StatTiles({
  totals,
  audience = "company",
}: {
  totals: Schemas["StatsTotals"];
  audience?: keyof typeof wording;
}) {
  const words = wording[audience];
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Tile
        label="Clicks"
        value={formatCount(totals.clicks)}
        hint={words.clicks}
      />
      <Tile
        label={words.customers}
        value={formatCount(totals.referredCustomers)}
        hint={words.customersHint}
      />
      <Tile
        label="Conversion rate"
        value={formatRate(totals.conversionRate)}
        hint={words.rate}
      />
    </div>
  );
}
