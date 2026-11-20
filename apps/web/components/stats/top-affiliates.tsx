import type { Schemas } from "@dop/api-client";
import { formatCount, formatRate } from "./format";

/** The affiliates who sent the most customers in the range. */
export function TopAffiliates({
  affiliates,
}: {
  affiliates: Schemas["AffiliateStats"][];
}) {
  if (affiliates.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No affiliate activity in this range yet.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className="py-2 pr-4 font-medium">
              Affiliate
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">
              Clicks
            </th>
            <th scope="col" className="py-2 pr-4 text-right font-medium">
              Customers
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Conversion
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {affiliates.map((a) => (
            <tr key={a.affiliateId}>
              <th scope="row" className="py-2 pr-4 text-left font-medium">
                {a.name}
              </th>
              <td className="py-2 pr-4 text-right tabular-nums">
                {formatCount(a.clicks)}
              </td>
              <td className="py-2 pr-4 text-right tabular-nums">
                {formatCount(a.referredCustomers)}
              </td>
              <td className="py-2 text-right tabular-nums">
                {formatRate(a.conversionRate)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
