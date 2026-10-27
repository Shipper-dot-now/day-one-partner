import { ApiError, type createApiClient, dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { McpConfig } from "./env.ts";

const read = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: true,
};
const write = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: true,
};
async function result(run: () => Promise<object>): Promise<CallToolResult> {
  try {
    return { content: [{ type: "text", text: JSON.stringify(await run()) }] };
  } catch (error) {
    return {
      content: [
        {
          type: "text",
          text:
            error instanceof ApiError
              ? `Migration API returned ${error.status}. Check workspace access and the dashboard's migration issues.`
              : "Migration request failed. Check server configuration and connectivity.",
        },
      ],
      isError: true,
    };
  }
}
export function registerConnectorTools(
  server: McpServer,
  client: ReturnType<typeof createApiClient>,
  config: McpConfig,
) {
  const path = { workspaceId: config.DOP_WORKSPACE_ID };
  server.registerTool(
    "list_migration_connectors",
    {
      description: "Read discovered source migrations and their summaries.",
      inputSchema: {},
      annotations: read,
    },
    () =>
      result(() =>
        dataOrThrow(
          client.GET("/v1/workspaces/{workspaceId}/migrations/connectors", {
            params: { path },
          }),
        ),
      ),
  );
  server.registerTool(
    "get_migration_connector",
    {
      description:
        "Read counts, currencies, pending settings and preserved source records before requesting approval to switch.",
      inputSchema: { connectorId: z.uuid() },
      annotations: read,
    },
    ({ connectorId }) =>
      result(() =>
        dataOrThrow(
          client.GET(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}",
            { params: { path: { ...path, connectorId } } },
          ),
        ),
      ),
  );
  registerWriteTools(server, client, config);
}
function registerWriteTools(
  server: McpServer,
  client: ReturnType<typeof createApiClient>,
  config: McpConfig,
) {
  const path = { workspaceId: config.DOP_WORKSPACE_ID };
  server.registerTool(
    "connect_migration_source",
    {
      description:
        "Discover a source account using credentials configured in this MCP process's environment. Never request keys in chat. This only reads the source and stages records; it does not approve financial imports.",
      inputSchema: {
        source: z.enum(["rewardful", "firstpromoter", "tolt", "dub"]),
      },
      annotations: write,
    },
    ({ source }) =>
      result(() => {
        const keys = {
          rewardful: config.DOP_REWARDFUL_API_KEY,
          firstpromoter: config.DOP_FIRSTPROMOTER_API_KEY,
          tolt: config.DOP_TOLT_API_KEY,
          dub: config.DOP_DUB_API_KEY,
        };
        const apiKey = keys[source];
        if (!apiKey) throw new Error("Source credentials are not configured");
        return dataOrThrow(
          client.POST("/v1/workspaces/{workspaceId}/migrations/connectors", {
            params: { path },
            body: {
              id: crypto.randomUUID(),
              source,
              apiKey,
              ...(source === "firstpromoter" &&
              config.DOP_FIRSTPROMOTER_ACCOUNT_ID
                ? { accountId: config.DOP_FIRSTPROMOTER_ACCOUNT_ID }
                : {}),
            },
          }),
        );
      }),
  );
  server.registerTool(
    "switch_migration_source",
    {
      description:
        "Import the reviewed source snapshot after the owner approves its summary. Payouts stay held until source commissions and payouts are confirmed off after import. Unsupported records stay paused. Source changes require a new summary.",
      inputSchema: {
        connectorId: z.uuid(),
        fingerprint: z.string().min(1),
        confirmSourceStopped: z.literal(true).optional(),
      },
      annotations: write,
    },
    ({ connectorId, fingerprint, confirmSourceStopped }) =>
      result(() =>
        dataOrThrow(
          client.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/switch",
            {
              params: { path: { ...path, connectorId } },
              body: {
                fingerprint,
                ...(confirmSourceStopped ? { confirmSourceStopped } : {}),
              },
            },
          ),
        ),
      ),
  );
  registerRecoveryTools(server, client, config);
  registerSourceStoppedTool(server, client, config.DOP_WORKSPACE_ID);
  registerAttributionTool(server, client, config.DOP_WORKSPACE_ID);
}
function registerSourceStoppedTool(
  server: McpServer,
  client: ReturnType<typeof createApiClient>,
  workspaceId: string,
) {
  server.registerTool(
    "confirm_migration_source_stopped",
    {
      description:
        "Record the owner's explicit confirmation that source commission processing and payouts are off after import. Clears this source's payout hold. Other source holds and unverified balances remain held.",
      inputSchema: { connectorId: z.uuid(), confirmed: z.literal(true) },
      annotations: write,
    },
    ({ connectorId, confirmed }) =>
      result(() =>
        dataOrThrow(
          client.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/source-stopped",
            {
              params: { path: { workspaceId, connectorId } },
              body: { confirmed },
            },
          ),
        ),
      ),
  );
}
function registerRecoveryTools(
  server: McpServer,
  client: ReturnType<typeof createApiClient>,
  config: McpConfig,
) {
  const path = { workspaceId: config.DOP_WORKSPACE_ID };
  server.registerTool(
    "map_migration_program",
    {
      description:
        "Confirm an existing destination program has the same source terms. Ask the owner to verify any terms unavailable through the API before confirming.",
      inputSchema: {
        connectorId: z.uuid(),
        sourceProgramId: z.string(),
        destinationProgramId: z.uuid(),
        confirmMatchingTerms: z.literal(true),
      },
      annotations: write,
    },
    ({ connectorId, ...body }) =>
      result(() =>
        dataOrThrow(
          client.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/programs",
            { params: { path: { ...path, connectorId } }, body },
          ),
        ),
      ),
  );
  server.registerTool(
    "retry_migration_connector",
    {
      description:
        "Resume a failed migration from its saved position after resolving the reported issue.",
      inputSchema: { connectorId: z.uuid() },
      annotations: write,
    },
    ({ connectorId }) =>
      result(() =>
        dataOrThrow(
          client.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/retry",
            { params: { path: { ...path, connectorId } } },
          ),
        ),
      ),
  );
}

function registerAttributionTool(
  server: McpServer,
  client: ReturnType<typeof createApiClient>,
  workspaceId: string,
) {
  server.registerTool(
    "confirm_migration_attribution",
    {
      description:
        "Confirm the source's first-click or last-click setting when its API omits it. Ask the owner to check this setting before confirming.",
      inputSchema: {
        connectorId: z.uuid(),
        sourceProgramId: z.string(),
        attribution: z.enum(["first_click", "last_click"]),
        confirmMatchingTerms: z.literal(true),
      },
      annotations: write,
    },
    ({ connectorId, ...body }) =>
      result(() =>
        dataOrThrow(
          client.POST(
            "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/terms",
            { params: { path: { workspaceId, connectorId } }, body },
          ),
        ),
      ),
  );
}
