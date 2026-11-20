"use client";

import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DailyChart } from "./daily-chart";
import { formatDay } from "./format";
import { MoneyTiles } from "./money-tiles";
import { type StatsDays, useProgramStats } from "./queries";
import { RangeTabs } from "./range-tabs";
import { StatTiles } from "./stat-tiles";
import { TopAffiliates } from "./top-affiliates";

/** The company's view: totals, a daily chart and its top affiliates. */
export function ProgramStats({ workspaceId }: { workspaceId: string }) {
  const [days, setDays] = useState<StatsDays>("30");
  const { data, isPending, isError } = useProgramStats(workspaceId, days);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangeTabs value={days} onChange={setDays} />
        {data && (
          <p className="text-muted-foreground text-sm">
            {formatDay(data.range.from)} – {formatDay(data.range.to)}
          </p>
        )}
      </div>
      {isError && (
        <p className="text-destructive text-sm">
          Stats couldn't load. Try again in a moment.
        </p>
      )}
      {isPending && <Skeleton className="h-96 w-full" />}
      {data && (
        <>
          <StatTiles totals={data.totals} />
          <MoneyTiles money={data.money} />
          <Card>
            <CardHeader>
              <CardTitle>Per day</CardTitle>
            </CardHeader>
            <CardContent>
              <DailyChart daily={data.daily} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Top affiliates</CardTitle>
              <CardDescription>
                By referred customers, then clicks.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <TopAffiliates affiliates={data.topAffiliates} />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
