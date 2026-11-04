import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import {
  OpeningBalanceJson,
  openingBalances,
} from "../commissions/opening-balances.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { workspaceErrors } from "../lib/openapi.ts";

/** Balances imported from another platform, apart from commissions. */
export function openingBalanceRoutes(deps: AppDeps) {
  const route = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/commissions/opening-balances",
    summary: "Balances imported from another platform, by affiliate",
    middleware: [
      requireWorkspace(deps.db, ["owner", "admin", "member"]),
    ] as const,
    request: { params: z.object({ workspaceId: z.string().min(1) }) },
    responses: {
      200: {
        description: "Each affiliate's imported balance, owed and held",
        content: {
          "application/json": {
            schema: z.object({ balances: z.array(OpeningBalanceJson) }),
          },
        },
      },
      ...workspaceErrors,
    },
  });
  return new OpenAPIHono<AppEnv>().openapi(route, async (c) => {
    const balances = await openingBalances(deps.db, {
      workspaceId: c.get("workspace").id,
      livemode: deps.stripe.livemode,
      now: new Date(),
    });
    return c.json({ balances }, 200);
  });
}
