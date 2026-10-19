import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

export function stripeDisconnectRoutes({ db, stripe }: AppDeps) {
  const disconnect = createRoute({
    method: "delete",
    path: "/v1/workspaces/{workspaceId}/stripe",
    summary: "Disconnect the workspace's Stripe account",
    description:
      "Stops reading the account's events and deletes our stored key or tokens. Commissions already recorded are kept.",
    middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
    request: { params: z.object({ workspaceId: z.string().min(1) }) },
    responses: {
      204: { description: "Disconnected" },
      ...workspaceErrors,
      409: errorResponse("Stripe isn't connected"),
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(disconnect, async (c) => {
    const ended = await stripe.connections.disconnect(
      c.get("workspace").id,
      stripe.livemode,
    );
    if (!ended) return c.json({ error: "not_connected" }, 409);
    return c.body(null, 204);
  });
}
