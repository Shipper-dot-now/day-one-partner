import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { completeStripeConnection } from "../stripe/complete-connection.ts";
import {
  ConnectionJson,
  connectionToJson,
  KeySetupJson,
  keySetup,
} from "../stripe/connection-json.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });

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
            schema: z.object({
              // A union, not .nullable(): that would mark the shared
              // StripeConnection schema itself as nullable.
              connection: z.union([ConnectionJson, z.null()]),
              keySetup: KeySetupJson,
              /** Whether this install also offers its Stripe App. */
              appEnabled: z.boolean(),
            }),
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
      409: errorResponse("No Stripe App here (stripe_app_disabled)"),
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
          connection: connection ? connectionToJson(connection) : null,
          keySetup: keySetup(stripe.livemode),
          appEnabled: stripe.appEnabled,
        },
        200,
      );
    })
    .openapi(startConnect, (c) => {
      if (!stripe.appEnabled)
        return c.json({ error: "stripe_app_disabled" }, 409);
      const state = stateSigner.sign(
        {
          purpose: "stripe-connect",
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
