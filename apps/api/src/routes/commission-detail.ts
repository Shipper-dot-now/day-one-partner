import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import { commissionDetail } from "../commissions/detail.ts";
import { CommissionDetailJson } from "../commissions/detail-json.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { workspaceErrors } from "../lib/openapi.ts";

export function commissionDetailRoutes({ db, stripe }: AppDeps) {
  const detail = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/commissions/{commissionId}",
    summary: "The earned rule, sale and adjustment history of a commission",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: {
      params: z.object({
        workspaceId: z.string().min(1),
        commissionId: z.uuid(),
      }),
    },
    responses: {
      200: {
        description: "Commission details",
        content: { "application/json": { schema: CommissionDetailJson } },
      },
      ...workspaceErrors,
    },
  });
  return new OpenAPIHono<AppEnv>().openapi(detail, async (c) => {
    const result = await commissionDetail(db, {
      ...c.req.valid("param"),
      workspaceId: c.get("workspace").id,
      livemode: stripe.livemode,
      now: new Date(),
    });
    if (!result) return c.json({ error: "commission_not_found" }, 404);
    return c.json(result, 200);
  });
}
