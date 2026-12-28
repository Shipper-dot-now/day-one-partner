import type { Schemas } from "@dop/api-client";
import type { ReportDimension } from "@dop/core";
import { formatCount, formatRate } from "@/components/stats/format";
import { DIMENSION_LABELS } from "./report-filters";
import { amounts } from "./report-totals";

const COLUMNS = [
  "Clicks",
  "Referred",
  "Paying",
  "Conversion",
  "Sales",
  "Commissions",
] as const;

/** One line per affiliate, program, link, source, host or page. */
export function ReportTable({
  by,
  rows,
  rowCount,
}: {
  by: ReportDimension;
  rows: Schemas["ReportRow"][];
  rowCount: number;
}) {
  if (rows.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Nothing happened in this range yet.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="py-2 pr-4 font-medium">
                {DIMENSION_LABELS[by]}
              </th>
              {COLUMNS.map((column) => (
                <th
                  key={column}
                  scope="col"
                  className="py-2 pr-4 text-right font-medium last:pr-0"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row) => (
              <tr key={row.key ?? "none"}>
                <th
                  scope="row"
                  className="max-w-72 truncate py-2 pr-4 text-left font-medium"
                  title={row.label}
                >
                  {row.label}
                </th>
                <td className="py-2 pr-4 text-right tabular-nums">
                  {row.clicks === null ? "—" : formatCount(row.clicks)}
                </td>
                <td className="py-2 pr-4 text-right tabular-nums">
                  {formatCount(row.referredCustomers)}
                </td>
                <td className="py-2 pr-4 text-right tabular-nums">
                  {formatCount(row.payingCustomers)}
                </td>
                <td className="py-2 pr-4 text-right tabular-nums">
                  {formatRate(row.conversionRate)}
                </td>
                <td className="py-2 pr-4 text-right tabular-nums">
                  {amounts(row.sales)}
                </td>
                <td className="py-2 text-right tabular-nums">
                  {amounts(row.commissions)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rowCount > rows.length && (
        <p className="text-muted-foreground text-xs">
          Showing the top {formatCount(rows.length)} of {formatCount(rowCount)}.
          Download the CSV for every row.
        </p>
      )}
    </div>
  );
}
