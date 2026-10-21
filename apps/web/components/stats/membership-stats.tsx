"use client";

import type { Schemas } from "@dop/api-client";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { DailyChart } from "./daily-chart";
import { type StatsDays, useEmbedStats, useMembershipStats } from "./queries";
import { RangeTabs } from "./range-tabs";
import { StatTiles } from "./stat-tiles";

type OwnStats = {
  data: Schemas["MembershipStats"] | undefined;
  isPending: boolean;
  isError: boolean;
};

/** A promoter's results: tiles and a daily chart, whoever's asking. */
function OwnStatsPanel({
  days,
  onDaysChange,
  stats,
}: {
  days: StatsDays;
  onDaysChange: (days: StatsDays) => void;
  stats: OwnStats;
}) {
  const { data, isPending, isError } = stats;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-medium">Your results</h3>
        <RangeTabs value={days} onChange={onDaysChange} />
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

/** A signed-in promoter's own clicks, customers and conversion. */
export function MembershipStats({ affiliateId }: { affiliateId: string }) {
  const [days, setDays] = useState<StatsDays>("30");
  const stats = useMembershipStats(affiliateId, days);
  return <OwnStatsPanel days={days} onDaysChange={setDays} stats={stats} />;
}

/** The same, for a customer on a company's embedded page. */
export function EmbedStats({ pass }: { pass: string }) {
  const [days, setDays] = useState<StatsDays>("30");
  const stats = useEmbedStats(pass, days);
  return <OwnStatsPanel days={days} onDaysChange={setDays} stats={stats} />;
}
