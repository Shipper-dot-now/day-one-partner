"use client";

import { localDay } from "@dop/core";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { usePrograms } from "@/components/program/queries";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { dateProblem, type PresetId, presetRange } from "./presets";
import {
  type ReportFilters,
  useReport,
  useReportCsv,
  viewerTimeZone,
} from "./queries";
import { DIMENSION_LABELS, ReportFiltersBar } from "./report-filters";
import { ReportTable } from "./report-table";
import { ReportTotals } from "./report-totals";

const withYear = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** "Dec 26, 2026" for "2026-12-26"; the day is already local. */
const formatDay = (day: string) =>
  withYear.format(new Date(`${day}T00:00:00Z`));

/** What to tell the viewer when the report didn't load. */
function rangeProblem(message: string): string {
  if (message.includes("range_too_long")) {
    return "A report covers at most 366 days. Pick a shorter range.";
  }
  if (message.includes("range_reversed")) {
    return "The first day is after the last day. Pick the dates again.";
  }
  return "The report couldn't load. Try again in a moment.";
}

const today = () => localDay(new Date(), viewerTimeZone());

/** The company's reports: any range, split by what it picks. */
export function ProgramReport({ workspaceId }: { workspaceId: string }) {
  const [preset, setPreset] = useState<PresetId>("30");
  const [filters, setFilters] = useState<ReportFilters>(() => ({
    ...presetRange("30", today()),
    by: "affiliate",
  }));
  const programs = usePrograms(workspaceId).data ?? [];
  const problem = dateProblem(filters);
  const { data, isPending, isError, error } = useReport(
    workspaceId,
    filters,
    problem === null,
  );
  const download = useReportCsv();

  const pickPreset = (next: PresetId) => {
    setPreset(next);
    if (next !== "custom") {
      setFilters({ ...filters, ...presetRange(next, today()) });
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <ReportFiltersBar
          preset={preset}
          onPreset={pickPreset}
          filters={filters}
          onChange={setFilters}
          programs={programs}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={download.isPending || problem !== null}
          onClick={() => download.mutate({ workspaceId, filters })}
        >
          <DownloadIcon />
          {download.isPending ? "Downloading…" : "Download CSV"}
        </Button>
      </div>
      {problem === "reversed" && (
        <p className="text-destructive text-sm">
          The first day is after the last day. Pick the dates again.
        </p>
      )}
      {problem === null && isError && (
        <p className="text-destructive text-sm">
          {rangeProblem(error.message)}
        </p>
      )}
      {isPending && problem === null && <Skeleton className="h-96 w-full" />}
      {data && problem !== "reversed" && (
        <>
          <p className="text-muted-foreground text-sm">
            {formatDay(data.range.from)} – {formatDay(data.range.to)}, compared
            with {formatDay(data.previousRange.from)} –{" "}
            {formatDay(data.previousRange.to)}
          </p>
          <ReportTotals report={data} />
          <Card>
            <CardHeader>
              <CardTitle>
                By {DIMENSION_LABELS[data.by].toLowerCase()}
              </CardTitle>
              <CardDescription>
                Most paying customers first. Customers and sales count under the
                click that brought them.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ReportTable
                by={data.by}
                rows={data.rows}
                rowCount={data.rowCount}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
