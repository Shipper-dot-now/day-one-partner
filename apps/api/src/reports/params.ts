import {
  addDays,
  localDay,
  type ReportRange,
  rangeBounds,
  reportRanges,
} from "@dop/core";
import type { z } from "@hono/zod-openapi";
import type { ReportQuery } from "./dimensions.ts";
import type { ReportParamsJson } from "./json.ts";

type Params = z.infer<typeof ReportParamsJson>;

export type ResolvedReport = {
  current: ReportQuery;
  previous: ReportQuery;
  days: number;
};

/** The days asked for: to defaults to today in tz, from to 29 days before. */
function requestedRange(params: Params, now: Date): ReportRange {
  const to = params.to ?? localDay(now, params.tz);
  return { from: params.from ?? addDays(to, -29), to };
}

/** The report's two queries, or why the range can't be reported on. */
export function resolveReport(input: {
  params: Params;
  workspaceId: string;
  livemode: boolean;
  now: Date;
}):
  | ({ ok: true } & ResolvedReport)
  | { ok: false; error: "range_reversed" | "range_too_long" } {
  const { params } = input;
  const ranges = reportRanges(requestedRange(params, input.now));
  if (!ranges.ok) return ranges;
  const query = (range: ReportRange): ReportQuery => ({
    workspaceId: input.workspaceId,
    programId: params.programId,
    livemode: input.livemode,
    timeZone: params.tz,
    range,
    ...rangeBounds(range),
  });
  return {
    ok: true,
    current: query(ranges.current),
    previous: query(ranges.previous),
    days: ranges.days,
  };
}

export const RANGE_PROBLEMS = {
  range_reversed: "from is after to",
  range_too_long: "A report covers at most 366 days",
} as const;
