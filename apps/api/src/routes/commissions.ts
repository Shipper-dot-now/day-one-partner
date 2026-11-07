import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import { CommissionJson, CommissionTotalsJson } from "../commissions/json.ts";
import { commissionTotals, listCommissions } from "../commissions/queries.ts";
import { reviewCommission } from "../commissions/review.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { commissionAdjustmentRoutes } from "./commission-adjustments.ts";
import { openingBalanceRoutes } from "./commission-opening-balances.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});

export function commissionRoutes(deps: AppDeps) {
  const { db, stripe } = deps;
  const anyone = requireWorkspace(db, ["owner", "admin", "member"]);

  const list = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/commissions",
    summary: "Commissions, newest first",
    middleware: [anyone] as const,
    request: {
      params: WorkspaceParams,
      query: z.object({
        /** Only commissions held for review. */
        held: z.enum(["true", "false"]).optional(),
        /** The last id of the previous page. */
        before: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      }),
    },
    responses: {
      200: {
        description: "A page of commissions; nextBefore fetches the next",
        content: json(
          z.object({
            commissions: z.array(CommissionJson),
            nextBefore: z.uuid().nullable(),
          }),
        ),
      },
      ...workspaceErrors,
    },
  });

  const totals = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/commissions/totals",
    summary: "What's pending, due and held, by currency",
    middleware: [anyone] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: {
        description: "Totals in minor units",
        content: json(z.object({ totals: z.array(CommissionTotalsJson) })),
      },
      ...workspaceErrors,
    },
  });

  const review = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/commissions/{commissionId}/review",
    summary: "Approve or reject a commission held for review",
    middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
    request: {
      params: WorkspaceParams.extend({ commissionId: z.uuid() }),
      body: {
        required: true,
        content: json(z.object({ decision: z.enum(["approve", "reject"]) })),
      },
    },
    responses: {
      204: { description: "Reviewed" },
      ...workspaceErrors,
      409: errorResponse("The commission isn't held for review"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .route("/", openingBalanceRoutes(deps))
    .route("/", commissionAdjustmentRoutes(deps))
    .openapi(list, async (c) => {
      const query = c.req.valid("query");
      const page = await listCommissions(db, {
        workspaceId: c.get("workspace").id,
        livemode: stripe.livemode,
        heldOnly: query.held === "true",
        before: query.before ?? null,
        limit: query.limit,
        now: new Date(),
      });
      const last = page.length === query.limit ? page.at(-1) : undefined;
      return c.json({ commissions: page, nextBefore: last?.id ?? null }, 200);
    })
    .openapi(totals, async (c) => {
      const rows = await commissionTotals(db, {
        workspaceId: c.get("workspace").id,
        livemode: stripe.livemode,
        now: new Date(),
      });
      return c.json({ totals: rows }, 200);
    })
    .openapi(review, async (c) => {
      const result = await reviewCommission(deps, {
        workspaceId: c.get("workspace").id,
        commissionId: c.req.valid("param").commissionId,
        decision: c.req.valid("json").decision,
        reviewedByUserId: c.get("session").user.id,
        now: new Date(),
      });
      if (result.ok) return c.body(null, 204);
      if (result.reason === "not_held")
        return c.json({ error: "not_held" }, 409);
      return c.json({ error: "commission_not_found" }, 404);
    });
}
