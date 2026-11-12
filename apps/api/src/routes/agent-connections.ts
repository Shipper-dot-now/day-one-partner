import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  type AgentConnection,
  listAgentConnections,
  revokeAgentConnection,
} from "../agents/connections.ts";
import { browserOnly } from "../auth/bearer.ts";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv, WorkspaceRole } from "../context.ts";
import { workspaceErrors } from "../lib/openapi.ts";

const Params = z.object({ workspaceId: z.string().min(1) });

const AgentConnectionJson = z
  .object({
    id: z.string(),
    /** Chosen by the agent when it registered, so not proof of who it is. */
    name: z.string().nullable(),
    /** The host it sends people back to after they approve it. */
    redirectHost: z.string().nullable(),
    connectedAt: z.iso.datetime(),
    lastActiveAt: z.iso.datetime(),
    user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  })
  .openapi("AgentConnection");

const toJson = (
  connection: AgentConnection,
): z.infer<typeof AgentConnectionJson> => ({
  ...connection,
  connectedAt: connection.connectedAt.toISOString(),
  lastActiveAt: connection.lastActiveAt.toISOString(),
});

const managesAll = (roles: readonly WorkspaceRole[]) =>
  roles.includes("owner") || roles.includes("admin");

/**
 * Agents connected to the workspace with OAuth. Owners and admins see and
 * disconnect everyone's; a member sees and disconnects their own. Only from
 * the dashboard: an agent can't see or disconnect agents.
 */
export function agentConnectionRoutes({ db, logger }: AppDeps) {
  const anyMember = requireWorkspace(db, ["owner", "admin", "member"]);
  const path = "/v1/workspaces/{workspaceId}/agent-connections";

  const list = createRoute({
    method: "get",
    path,
    summary: "Agents connected to the workspace by signing in",
    middleware: [browserOnly, anyMember] as const,
    request: { params: Params },
    responses: {
      200: {
        description:
          "Connections, most recently active first; a member's own only",
        content: {
          "application/json": {
            schema: z.object({
              agentConnections: z.array(AgentConnectionJson),
            }),
          },
        },
      },
      ...workspaceErrors,
    },
  });

  const revoke = createRoute({
    method: "delete",
    path: `${path}/{connectionId}`,
    summary: "Disconnect an agent; its access stops at once",
    middleware: [browserOnly, anyMember] as const,
    request: { params: Params.extend({ connectionId: z.string().min(1) }) },
    responses: {
      204: { description: "Disconnected" },
      ...workspaceErrors,
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(list, async (c) => {
      const workspace = c.get("workspace");
      const connections = await listAgentConnections(db, {
        workspaceId: workspace.id,
        userId: managesAll(workspace.roles)
          ? undefined
          : c.get("session").user.id,
      });
      return c.json({ agentConnections: connections.map(toJson) }, 200);
    })
    .openapi(revoke, async (c) => {
      const workspace = c.get("workspace");
      const { connectionId } = c.req.valid("param");
      const revoked = await revokeAgentConnection(db, {
        workspaceId: workspace.id,
        connectionId,
        userId: managesAll(workspace.roles)
          ? undefined
          : c.get("session").user.id,
      });
      if (!revoked) {
        return c.json({ error: "agent_connection_not_found" }, 404);
      }
      logger.info(
        { workspaceId: workspace.id, connectionId, ...revoked },
        "agent disconnected",
      );
      return c.body(null, 204);
    });
}
