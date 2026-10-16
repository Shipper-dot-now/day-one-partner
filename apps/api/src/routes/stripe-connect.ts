import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { workspaceErrors } from "../lib/openapi.ts";
import { completeStripeConnection } from "../stripe/complete-connection.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });

const Connection = z
  .object({
    stripeAccountId: z.string(),
    livemode: z.boolean(),
    status: z.enum(["active", "revoked"]),
    connectedAt: z.iso.datetime(),
  })
  .openapi("StripeConnection");

/** How long a user has to finish installing the app on Stripe. */
const STATE_TTL_SECONDS = 15 * 60;

export function stripeConnectRoutes(deps: AppDeps) {
  const { db, stripe, stateSigner, urls } = deps;

  const getConnection = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/stripe",
    summary: "The workspace's Stripe connection in this environment's mode",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: {
        description: "The connection, or null if Stripe isn't connected",
        content: {
          "application/json": {
            // A union, not .nullable(): that would mark the shared
            // StripeConnection schema itself as nullable.
            schema: z.object({ connection: z.union([Connection, z.null()]) }),
          },
        },
      },
      ...workspaceErrors,
    },
  });

  const startConnect = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/stripe/connect",
    summary: "Start installing the Stripe App on the workspace's account",
    middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: {
        description: "Send the user's browser to this URL",
        content: { "application/json": { schema: z.object({ url: z.url() }) } },
      },
      ...workspaceErrors,
    },
  });

  const callback = createRoute({
    method: "get",
    path: "/v1/stripe/oauth/callback",
    summary: "Stripe redirects here after the app is installed",
    request: {
      query: z.object({
        code: z.string().optional(),
        state: z.string().optional(),
        error: z.string().optional(),
      }),
    },
    responses: {
      302: { description: "Back to the dashboard with the outcome" },
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(getConnection, async (c) => {
      const connection = await stripe.connections.findForWorkspace(
        c.get("workspace").id,
        stripe.livemode,
      );
      return c.json(
        {
          connection: connection
            ? {
                stripeAccountId: connection.stripeAccountId,
                livemode: connection.livemode,
                status: connection.status,
                connectedAt: connection.connectedAt.toISOString(),
              }
            : null,
        },
        200,
      );
    })
    .openapi(startConnect, (c) => {
      const state = stateSigner.sign(
        {
          workspaceId: c.get("workspace").id,
          userId: c.get("session").user.id,
        },
        STATE_TTL_SECONDS,
      );
      const url = stripe.oauth.authorizeUrl({
        state,
        // Through the dashboard's proxy, so the session cookie comes along.
        redirectUri: `${urls.web}/v1/stripe/oauth/callback`,
      });
      return c.json({ url }, 200);
    })
    .openapi(callback, async (c) => {
      const outcome = await completeStripeConnection(deps, {
        query: c.req.valid("query"),
        userId: c.get("session")?.user.id,
        requestId: c.get("requestId"),
      });
      const target = new URL(
        outcome.workspaceId
          ? `/workspaces/${outcome.workspaceId}/settings/stripe`
          : "/settings/stripe",
        urls.web,
      );
      target.searchParams.set("status", outcome.ok ? "connected" : "error");
      if (!outcome.ok) target.searchParams.set("reason", outcome.reason);
      return c.redirect(target.toString(), 302);
    });
}
