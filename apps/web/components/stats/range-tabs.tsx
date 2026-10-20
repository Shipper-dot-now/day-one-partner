"use client";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { StatsDays } from "./queries";

/** Last 7, 30 or 90 days. */
export function RangeTabs({
  value,
  onChange,
}: {
  value: StatsDays;
  onChange: (days: StatsDays) => void;
}) {
  return (
    <Tabs value={value} onValueChange={(days) => onChange(days as StatsDays)}>
      <TabsList>
        <TabsTrigger value="7">7 days</TabsTrigger>
        <TabsTrigger value="30">30 days</TabsTrigger>
        <TabsTrigger value="90">90 days</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
