"use client";

import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { DailyChart } from "./daily-chart";
import { type StatsDays, useMembershipStats } from "./queries";
import { RangeTabs } from "./range-tabs";
import { StatTiles } from "./stat-tiles";

/** A promoter's own clicks, customers and conversion in one program. */
export function MembershipStats({ affiliateId }: { affiliateId: string }) {
  const [days, setDays] = useState<StatsDays>("30");
  const { data, isPending, isError } = useMembershipStats(affiliateId, days);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium">Your results</h3>
        <RangeTabs value={days} onChange={setDays} />
      </div>
      {isError && (
        <p className="text-destructive text-sm">
          Your stats couldn't load. Try again in a moment.
        </p>
      )}
      {isPending && <Skeleton className="h-64 w-full" />}
      {data && (
        <>
          <StatTiles totals={data.totals} />
          <DailyChart daily={data.daily} />
        </>
      )}
    </div>
  );
}
