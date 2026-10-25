"use client";

import type { Schemas } from "@dop/api-client";
import { QueryReadError } from "@/components/query-read-error";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/money";
import { useCommissionTotals } from "./queries";

const columns = [
  { key: "pending", label: "Pending", hint: "Still within the refund window" },
  { key: "due", label: "Due", hint: "Owed now, after earlier payouts" },
  { key: "held", label: "Held for review", hint: "Waiting for your decision" },
  { key: "paid", label: "Paid out", hint: "Marked paid on the Payouts page" },
] as const;

function total(
  totals: Schemas["CommissionTotals"][],
  key: (typeof columns)[number]["key"],
) {
  const amounts = totals.filter((t) => t[key] !== "0");
  if (amounts.length === 0)
    return formatMoney({ amount: "0", currency: totals[0]?.currency ?? "USD" });
  return amounts
    .map((t) => formatMoney({ amount: t[key], currency: t.currency }))
    .join(" · ");
}

/** What's owed to affiliates right now, by status. */
export function CommissionTotals({ workspaceId }: { workspaceId: string }) {
  const { data: totals, isError, refetch } = useCommissionTotals(workspaceId);
  if (isError)
    return <QueryReadError subject="the totals" retry={() => void refetch()} />;
  if (!totals) return <Skeleton className="h-28 w-full" />;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {columns.map((column) => (
        <Card key={column.key} size="sm">
          <CardHeader>
            <CardDescription>{column.label}</CardDescription>
            <CardTitle className="font-semibold text-2xl tabular-nums tracking-tight">
              {total(totals, column.key)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-muted-foreground text-xs">
            {column.hint}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
