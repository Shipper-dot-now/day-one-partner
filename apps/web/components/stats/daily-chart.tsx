"use client";

import type { Schemas } from "@dop/api-client";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatCount, formatDay } from "./format";

type Metric = "clicks" | "referredCustomers";

const config = {
  clicks: { label: "Clicks", color: "var(--chart-1)" },
  referredCustomers: { label: "Referred customers", color: "var(--chart-1)" },
} satisfies ChartConfig;

/** For screen readers and anyone who wants the exact numbers. */
function DailyTable({ daily }: { daily: Schemas["StatsDay"][] }) {
  return (
    <table className="sr-only">
      <caption>Clicks and referred customers per day</caption>
      <thead>
        <tr>
          <th scope="col">Day</th>
          <th scope="col">Clicks</th>
          <th scope="col">Referred customers</th>
        </tr>
      </thead>
      <tbody>
        {daily.map((d) => (
          <tr key={d.day}>
            <th scope="row">{formatDay(d.day)}</th>
            <td>{d.clicks}</td>
            <td>{d.referredCustomers}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * One measure per day. Clicks and customers differ by orders of magnitude,
 * so they take turns on one axis rather than sharing two.
 */
export function DailyChart({
  daily,
  emptyMessage = "No clicks in this range yet.",
}: {
  daily: Schemas["StatsDay"][];
  /** Shown instead of an all-zero chart. */
  emptyMessage?: string;
}) {
  const [metric, setMetric] = useState<Metric>("clicks");
  if (daily.every((d) => d.clicks === 0 && d.referredCustomers === 0)) {
    return (
      <div className="flex h-40 items-center justify-center rounded-lg border border-dashed px-6 text-center text-muted-foreground text-sm">
        {emptyMessage}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <Tabs
        value={metric}
        onValueChange={(value) => setMetric(value as Metric)}
      >
        <TabsList>
          <TabsTrigger value="clicks">Clicks</TabsTrigger>
          <TabsTrigger value="referredCustomers">
            Referred customers
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <ChartContainer config={config} className="aspect-auto h-64 w-full">
        <BarChart
          data={daily}
          margin={{ left: 0, right: 8 }}
          barCategoryGap={2}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="day"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={24}
            tickFormatter={formatDay}
          />
          <YAxis
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            width={36}
            tickFormatter={formatCount}
          />
          <ChartTooltip
            cursor={{ fillOpacity: 0.5 }}
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) =>
                  formatDay(String(payload[0]?.payload?.day ?? ""))
                }
              />
            }
          />
          <Bar
            dataKey={metric}
            fill={`var(--color-${metric})`}
            radius={[4, 4, 0, 0]}
            maxBarSize={28}
          />
        </BarChart>
      </ChartContainer>
      <DailyTable daily={daily} />
    </div>
  );
}
