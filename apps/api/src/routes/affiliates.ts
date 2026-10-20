import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { decideOnAffiliate } from "../programs/enrollment.ts";
import { AffiliateJson } from "../programs/json.ts";
import { listAffiliates } from "../programs/queries.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });

export function affiliateRoutes(deps: AppDeps) {
  const { db } = deps;

  const list = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/programs/{programId}/affiliates",
    summary: "A program's affiliates and applicants",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params: WorkspaceParams.extend({ programId: z.uuid() }) },
    responses: {
      200: {
        description: "Newest applications first",
        content: {
          "application/json": {
            schema: z.object({ affiliates: z.array(AffiliateJson) }),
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
      const affiliates = await listAffiliates(db, {
        workspaceId: c.get("workspace").id,
        programId: c.req.valid("param").programId,
      });
      return c.json({ affiliates }, 200);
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
        { boss: deps.boss, webUrl: deps.urls.web },
      );
      if (result.ok) return c.body(null, 204);
      if (result.reason === "not_applicable") {
        return c.json({ error: "decision_not_applicable" }, 409);
      }
      return c.json({ error: "affiliate_not_found" }, 404);
    });
}
