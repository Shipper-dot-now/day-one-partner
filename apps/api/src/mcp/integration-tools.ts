import { dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { apiResult, destructive, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const embedPath = "/v1/workspaces/{workspaceId}/programs/{programId}/embed";

/**
 * How the program connects to the company's own systems: the refer-a-friend
 * embed in its app, and the daily check of our records against Stripe.
 */
export function registerIntegrationTools(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "get_embed_settings",
    {
      description:
        "Read a program's refer-a-friend embed settings: the page the company's app frames (with ?token= added, a token its server signs) and when the signing secret was made (null until there is one). See the dashboard's Refer a friend page for the integration. Owners and admins only.",
      inputSchema: { programId: z.uuid() },
      annotations: readOnly,
    },
    ({ programId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(embedPath, { params: { path: { workspaceId, programId } } }),
        ),
      ),
  );
  server.registerTool(
    "rotate_embed_secret",
    {
      description:
        "Make a new secret for signing refer-a-friend embed tokens and return it, shown this once. The old secret stops working at once, so the company's live embed breaks until its server uses the new one: ask the owner first, and have them store it as a server secret, never in code or chat logs. Owners and admins only.",
      inputSchema: { programId: z.uuid() },
      annotations: destructive,
    },
    ({ programId }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${embedPath}/secret`, {
            params: { path: { workspaceId, programId } },
          }),
        ),
      ),
  );
  server.registerTool(
    "get_reconciliation",
    {
      description:
        "Read the latest daily check of commissions against Stripe in the current mode: matched (nothing missing), fixed (missed payments, refunds or disputes were recorded; counts by kind) or failed (with the error), and when it finished. null before the first run.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(() =>
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/reconciliation", {
            params: { path: { workspaceId } },
          }),
        ),
      ),
  );
}
