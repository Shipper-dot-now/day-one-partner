import { findProviderConnection } from "@dop/providers";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { connectProvider, disconnectProvider } from "../providers/connect.ts";
import {
  PaymentProviderName,
  ProviderConnectionJson,
  ProviderStatusJson,
  providerConnectionToJson,
  providerSetup,
} from "../providers/connection-json.ts";

const params = z.object({
  workspaceId: z.string().min(1),
  provider: PaymentProviderName,
});

const path = "/v1/workspaces/{workspaceId}/payment-providers/{provider}";

export function paymentProviderRoutes(deps: AppDeps) {
  const status = createRoute({
    method: "get",
    path,
    summary: "The workspace's Paddle or Polar connection",
    middleware: [
      requireWorkspace(deps.db, ["owner", "admin", "member"]),
    ] as const,
    request: { params },
    responses: {
      200: {
        description: "The connection, if any, and how to create a key",
        content: { "application/json": { schema: ProviderStatusJson } },
      },
      ...workspaceErrors,
    },
  });

  const connect = createRoute({
    method: "post",
    path,
    summary: "Connect Paddle or Polar with an API key",
    description:
      "Checks the key, creates our webhook in the account, and stores both encrypted. Replaces an earlier connection to the same provider.",
    middleware: [requireWorkspace(deps.db, ["owner", "admin"])] as const,
    request: {
      params,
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
        description: "Connected; payments are tracked from now on",
        content: { "application/json": { schema: ProviderConnectionJson } },
      },
      ...workspaceErrors,
      409: errorResponse("The account is connected to another workspace"),
      422: errorResponse(
        "The key can't be used: not a key, wrong mode, refused, missing permissions, or our webhook couldn't be created",
      ),
    },
  });

  const disconnect = createRoute({
    method: "delete",
    path,
    summary: "Disconnect Paddle or Polar",
    description:
      "Deletes our webhook from the account and our stored key. Commissions already recorded are kept.",
    middleware: [requireWorkspace(deps.db, ["owner", "admin"])] as const,
    request: { params },
    responses: {
      204: { description: "Disconnected" },
      ...workspaceErrors,
      409: errorResponse("It isn't connected"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(status, async (c) => {
      const { provider } = c.req.valid("param");
      const connection = await findProviderConnection(deps.db, {
        workspaceId: c.get("workspace").id,
        provider,
        livemode: deps.stripe.livemode,
      });
      return c.json(
        {
          connection: connection ? providerConnectionToJson(connection) : null,
          setup: providerSetup(provider, deps.stripe.livemode),
        },
        200,
      );
    })
    .openapi(connect, async (c) => {
      const result = await connectProvider(deps, {
        provider: c.req.valid("param").provider,
        workspaceId: c.get("workspace").id,
        userId: c.get("session").user.id,
        apiKey: c.req.valid("json").apiKey,
      });
      if (result.ok)
        return c.json(providerConnectionToJson(result.connection), 200);
      if (result.reason === "account_in_use")
        return c.json({ error: result.reason }, 409);
      if (result.reason === "missing_permissions")
        return c.json({ error: result.reason, problems: result.missing }, 422);
      return c.json({ error: result.reason }, 422);
    })
    .openapi(disconnect, async (c) => {
      const ended = await disconnectProvider(deps, {
        workspaceId: c.get("workspace").id,
        provider: c.req.valid("param").provider,
      });
      if (!ended) return c.json({ error: "not_connected" }, 409);
      return c.body(null, 204);
    });
}
