import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { AFFILIATE_COLUMNS, affiliatePages } from "../exports/affiliates.ts";
import { COMMISSION_COLUMNS, commissionPages } from "../exports/commissions.ts";
import { CUSTOMER_COLUMNS, customerPages } from "../exports/customers.ts";
import {
  type ExportFilter,
  ExportQuery,
  exportFileName,
  programInWorkspace,
} from "../exports/filters.ts";
import { csvHeaders, csvStream, type ExportPager } from "../exports/stream.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

type Kind = "affiliates" | "commissions" | "customers";

type Scope = ExportFilter & {
  workspaceId: string;
  livemode: boolean;
  now: Date;
};

const KINDS: Record<
  Kind,
  {
    summary: string;
    description: string;
    columns: string[];
    pages: (db: AppDeps["db"], scope: Scope) => ExportPager;
    /** Whether the rows are one Stripe mode's (the file name says test). */
    moded: boolean;
  }
> = {
  affiliates: {
    summary: "Export affiliates as CSV",
    description:
      "Every affiliate and applicant, in the order they joined; from/to filter on when they applied. paying_customers counts customers in the current Stripe mode with a commission that still nets above zero. custom_rate is empty on the program's rate.",
    columns: AFFILIATE_COLUMNS,
    pages: affiliatePages,
    moded: false,
  },
  commissions: {
    summary: "Export commissions as CSV",
    description:
      "Commissions in the current Stripe mode, oldest payment first; from/to filter on when the customer paid (customer_paid_at). Each amount comes twice: as a decimal in major units (sale_amount) and as the exact integer of minor units (sale_amount_minor), with its currency. net is what the commission is worth now, after refunds, disputes, rejection and adjustments; adjustments_total is the sum of hand adjustments.",
    columns: COMMISSION_COLUMNS,
    pages: commissionPages,
    moded: true,
  },
  customers: {
    summary: "Export referred customers as CSV",
    description:
      "Customers credited to affiliates in the current Stripe mode, in the order they were recorded; from/to filter on referred_at. source says how: checkout (a tracked link), customer_metadata, subscription_metadata, promotion_code, signup, import or manual (credited by hand). A guest checkout has a payment intent instead of a customer.",
    columns: CUSTOMER_COLUMNS,
    pages: customerPages,
    moded: true,
  },
};

function exportRoute(deps: AppDeps, kind: Kind) {
  const { summary, description, columns } = KINDS[kind];
  return createRoute({
    method: "get",
    path: `/v1/workspaces/{workspaceId}/exports/${kind}.csv`,
    summary,
    description: `${description} Columns: ${columns.join(", ")}.`,
    // Whoever can read the list can download it.
    middleware: [
      requireWorkspace(deps.db, ["owner", "admin", "member"]),
    ] as const,
    request: {
      params: z.object({ workspaceId: z.string().min(1) }),
      query: ExportQuery,
    },
    responses: {
      200: {
        description:
          "A CSV file (RFC 4180, UTF-8, CRLF) with a header row, streamed",
        content: { "text/csv": { schema: z.string() } },
      },
      ...workspaceErrors,
      404: errorResponse("No such workspace, or no such program in it"),
    },
  });
}

function addExport(
  app: OpenAPIHono<AppEnv>,
  deps: AppDeps,
  kind: Kind,
): OpenAPIHono<AppEnv> {
  const { columns, pages, moded } = KINDS[kind];
  return app.openapi(exportRoute(deps, kind), async (c) => {
    const query = c.req.valid("query");
    const workspaceId = c.get("workspace").id;
    if (
      !(await programInWorkspace(deps.db, {
        workspaceId,
        programId: query.programId,
      }))
    ) {
      return c.json({ error: "program_not_found" }, 404);
    }
    const now = new Date();
    const { livemode } = deps.stripe;
    const body = csvStream({
      header: columns,
      pages: pages(deps.db, { ...query, workspaceId, livemode, now }),
      limit: query.limit,
      logger: deps.logger,
    });
    const name = exportFileName(kind, {
      livemode: moded ? livemode : null,
      now,
    });
    return c.body(body, 200, csvHeaders(name));
  });
}

/** CSV downloads of affiliates, commissions and referred customers. */
export function exportRoutes(deps: AppDeps) {
  let app = new OpenAPIHono<AppEnv>();
  for (const kind of ["affiliates", "commissions", "customers"] as const) {
    app = addExport(app, deps, kind);
  }
  return app;
}
