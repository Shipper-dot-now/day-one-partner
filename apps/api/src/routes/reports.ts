import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { exportFileName, programInWorkspace } from "../exports/filters.ts";
import { csvHeaders } from "../exports/stream.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { REPORT_CSV_ROWS, reportCsv } from "../reports/csv.ts";
import {
  ReportJson,
  ReportParamsJson,
  ReportQueryJson,
} from "../reports/json.ts";
import {
  RANGE_PROBLEMS,
  type ResolvedReport,
  resolveReport,
} from "../reports/params.ts";
import { reportRows, reportTotals } from "../reports/report.ts";

const description =
  "The program's numbers over any range of up to 366 days, split into rows by affiliate, program, referral link, how customers were credited (source), the host clicks came from (referrer) or the page they landed on, with the whole range's totals and the same number of days just before for comparison. Money is per currency, in exact minor units, in the current Stripe mode; sales and commissions cover commissioned payments made in the range that weren't rejected.";

const errors = {
  ...workspaceErrors,
  400: errorResponse(
    "The request doesn't match the schema (invalid_request), from is after to (range_reversed) or the range is over 366 days (range_too_long)",
  ),
  404: errorResponse("No such workspace, or no such program in it"),
};

const params = z.object({ workspaceId: z.string().min(1) });

type Params = z.infer<typeof ReportParamsJson>;

/** The report's queries, or the error response to send instead. */
type Refusal = { error: string; status: 400 | 404; problems?: string[] };

async function prepare(
  deps: AppDeps,
  { workspaceId, query }: { workspaceId: string; query: Params },
): Promise<Refusal | { resolved: ResolvedReport }> {
  if (
    !(await programInWorkspace(deps.db, {
      workspaceId,
      programId: query.programId,
    }))
  ) {
    return { error: "program_not_found", status: 404 };
  }
  const resolved = resolveReport({
    params: query,
    workspaceId,
    livemode: deps.stripe.livemode,
    now: new Date(),
  });
  if (!resolved.ok) {
    return {
      error: resolved.error,
      status: 400,
      problems: [RANGE_PROBLEMS[resolved.error]],
    };
  }
  return { resolved };
}

export function reportRoutes(deps: AppDeps) {
  const { db } = deps;
  const report = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/reports",
    summary: "A report: the program's numbers, split into rows",
    description,
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params, query: ReportQueryJson },
    responses: {
      200: {
        description: "The report",
        content: { "application/json": { schema: ReportJson } },
      },
      ...errors,
    },
  });

  const csv = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/reports.csv",
    summary: "Download a report's rows as CSV",
    description: `Every row of the same report (up to ${REPORT_CSV_ROWS}), best first. Columns: the grouping's name, key, clicks, referred_customers, paying_customers, conversion_rate, then per currency sales_XXX, sales_XXX_minor, commissions_XXX and commissions_XXX_minor (decimal major units, then exact minor units).`,
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params, query: ReportParamsJson },
    responses: {
      200: {
        description: "A CSV file (RFC 4180, UTF-8, CRLF) with a header row",
        content: { "text/csv": { schema: z.string() } },
      },
      ...errors,
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(report, async (c) => {
      const { limit, ...query } = c.req.valid("query");
      const prepared = await prepare(deps, {
        workspaceId: c.get("workspace").id,
        query,
      });
      if (!("resolved" in prepared)) {
        const { status, ...body } = prepared;
        return c.json(body, status);
      }
      const { current, previous, days } = prepared.resolved;
      const [rows, totals, previousTotals] = await Promise.all([
        reportRows(db, { query: current, by: query.by }),
        reportTotals(db, current),
        reportTotals(db, previous),
      ]);
      const body = {
        range: { ...current.range, tz: query.tz, days },
        previousRange: previous.range,
        by: query.by,
        totals,
        previousTotals,
        rows: rows.slice(0, limit),
        rowCount: rows.length,
      };
      return c.json(body, 200);
    })
    .openapi(csv, async (c) => {
      const query = c.req.valid("query");
      const prepared = await prepare(deps, {
        workspaceId: c.get("workspace").id,
        query,
      });
      if (!("resolved" in prepared)) {
        const { status, ...body } = prepared;
        return c.json(body, status);
      }
      const { current } = prepared.resolved;
      const rows = await reportRows(db, { query: current, by: query.by });
      const name = exportFileName(`report-${query.by.replace("_", "-")}`, {
        livemode: deps.stripe.livemode,
        now: new Date(),
      });
      return c.body(
        reportCsv({ by: query.by, rows: rows.slice(0, REPORT_CSV_ROWS) }),
        200,
        csvHeaders(name),
      );
    });
}
