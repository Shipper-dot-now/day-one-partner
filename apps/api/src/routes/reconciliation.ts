import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import { ReconciliationRunJson } from "../commissions/json.ts";
import { latestReconciliation } from "../commissions/queries.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { workspaceErrors } from "../lib/openapi.ts";

export function reconciliationRoutes({ db, stripe }: AppDeps) {
  const latest = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/reconciliation",
    summary: "The latest daily check against Stripe",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params: z.object({ workspaceId: z.string().min(1) }) },
    responses: {
      200: {
        description: "The latest run, or null before the first",
        content: {
          "application/json": {
            schema: z.object({
              run: z.union([ReconciliationRunJson, z.null()]),
            }),
          },
        },
      },
      ...workspaceErrors,
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(latest, async (c) => {
    const run = await latestReconciliation(
      db,
      c.get("workspace").id,
      stripe.livemode,
    );
    return c.json({ run }, 200);
  });
}
