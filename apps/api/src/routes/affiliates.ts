import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { listAffiliates } from "../programs/affiliate-list.ts";
import { decideOnAffiliate } from "../programs/enrollment.ts";
import { AffiliatePageJson } from "../programs/json.ts";
import { affiliateCustomerRoutes } from "./affiliate-customers.ts";
import { affiliateEnrollRoutes } from "./affiliate-enroll.ts";
import { affiliateRateRoutes } from "./affiliate-rate.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });

export function affiliateRoutes(deps: AppDeps) {
  const { db } = deps;

  const list = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/programs/{programId}/affiliates",
    summary: "A program's affiliates and applicants",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: {
      params: WorkspaceParams.extend({ programId: z.uuid() }),
      query: z.object({
        search: z.string().trim().max(200).default(""),
        status: z
          .enum(["pending", "approved", "rejected", "suspended"])
          .optional(),
        before: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      }),
    },
    responses: {
      200: {
        description: "Newest applications first",
        content: {
          "application/json": {
            schema: AffiliatePageJson,
          },
        },
      },
      ...workspaceErrors,
    },
  });

  const decide = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}/decision",
    summary: "Approve, reject or suspend an affiliate",
    middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
    request: {
      params: WorkspaceParams.extend({ affiliateId: z.uuid() }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              decision: z.enum(["approve", "reject", "suspend"]),
            }),
          },
        },
      },
    },
    responses: {
      204: { description: "Decision recorded" },
      ...workspaceErrors,
      409: errorResponse("The decision doesn't fit the affiliate's status"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(list, async (c) => {
      const page = await listAffiliates(db, {
        ...c.req.valid("query"),
        workspaceId: c.get("workspace").id,
        programId: c.req.valid("param").programId,
      });
      return c.json(page, 200);
    })
    .openapi(decide, async (c) => {
      const result = await decideOnAffiliate(
        db,
        {
          workspaceId: c.get("workspace").id,
          affiliateId: c.req.valid("param").affiliateId,
          decision: c.req.valid("json").decision,
          decidedByUserId: c.get("session").user.id,
          now: new Date(),
        },
        {
          boss: deps.boss,
          webUrl: deps.urls.web,
          livemode: deps.stripe.livemode,
        },
      );
      if (result.ok) return c.body(null, 204);
      if (result.reason === "not_applicable") {
        return c.json({ error: "decision_not_applicable" }, 409);
      }
      return c.json({ error: "affiliate_not_found" }, 404);
    })
    .route("/", affiliateEnrollRoutes(deps))
    .route("/", affiliateRateRoutes(deps))
    .route("/", affiliateCustomerRoutes(deps));
}
