import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { connectWithKey } from "../stripe/connect-with-key.ts";
import { ConnectionJson, connectionToJson } from "../stripe/connection-json.ts";

export function stripeKeyRoutes(deps: AppDeps) {
  const connect = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/stripe/key",
    summary: "Connect Stripe with a read-only restricted key",
    middleware: [requireWorkspace(deps.db, ["owner", "admin"])] as const,
    request: {
      params: z.object({ workspaceId: z.string().min(1) }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({ apiKey: z.string().min(1).max(500) }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "Connected; events are fetched every minute from now on",
        content: { "application/json": { schema: ConnectionJson } },
      },
      ...workspaceErrors,
      409: errorResponse("The account is connected to another workspace"),
      422: errorResponse(
        "The key can't be used: not a restricted key, wrong mode, unknown to Stripe, or missing permissions",
      ),
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(connect, async (c) => {
    const result = await connectWithKey(deps, {
      workspaceId: c.get("workspace").id,
      userId: c.get("session").user.id,
      apiKey: c.req.valid("json").apiKey,
    });
    if (result.ok) return c.json(connectionToJson(result.connection), 200);
    if (result.reason === "account_in_use") {
      return c.json({ error: result.reason }, 409);
    }
    if (result.reason === "missing_permissions") {
      return c.json({ error: result.reason, problems: result.missing }, 422);
    }
    return c.json({ error: result.reason }, 422);
  });
}
