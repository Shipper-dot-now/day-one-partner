"use client";

import type { Schemas } from "@dop/api-client";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { DailyChart } from "./daily-chart";
import {
  type StatsDays,
  useEmbedStats,
  useMembershipStats,
  useSiteStats,
} from "./queries";
import { RangeTabs } from "./range-tabs";
import { StatTiles } from "./stat-tiles";

type OwnStats = {
  data: Schemas["MembershipStats"] | undefined;
  isPending: boolean;
  isError: boolean;
};

/** An affiliate's results: tiles and a daily chart, whoever's asking. */
function OwnStatsPanel({
  days,
  onDaysChange,
  stats,
  heading = true,
}: {
  days: StatsDays;
  onDaysChange: (days: StatsDays) => void;
  stats: OwnStats;
  /** Off when a surrounding tab already says "Your results". */
  heading?: boolean;
}) {
  const { data, isPending, isError } = stats;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        {heading ? <h3 className="font-medium">Your results</h3> : <span />}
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
          <StatTiles totals={data.totals} audience="promoter" />
          <DailyChart
            daily={data.daily}
            emptyMessage="No clicks in this range yet. Share your link and they'll show up here."
          />
        </>
      )}
    </div>
  );
}

/** A signed-in affiliate's own clicks, customers and conversion. */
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

/** The same, on a company's own domain. */
export function SiteStats(props: {
  hostname: string;
  pass: string;
  affiliateId: string;
}) {
  const [days, setDays] = useState<StatsDays>("30");
  const stats = useSiteStats(props, days);
  return <OwnStatsPanel days={days} onDaysChange={setDays} stats={stats} />;
}
