import { dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { apiResult, changes, destructive, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const connectorPath = "/v1/workspaces/{workspaceId}/migrations/connectors";

/**
 * Moving a program from Rewardful, FirstPromoter, Tolt or Dub. The owner
 * connects the source in the dashboard, so its key never passes through
 * the agent; these tools review, approve and finish the switch.
 */
export function registerMigrationTools(server: McpServer, context: McpContext) {
  const { api, workspaceId } = context;
  server.registerTool(
    "list_migration_connectors",
    {
      description:
        "List the sources connected for import and their summaries. Sources are connected on the dashboard's Import page.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(() =>
        dataOrThrow(
          api.GET(connectorPath, { params: { path: { workspaceId } } }),
        ),
      ),
  );
  server.registerTool(
    "get_migration_connector",
    {
      description:
        "Read counts, currencies, pending settings and preserved source records before requesting approval to switch.",
      inputSchema: { connectorId: z.uuid() },
      annotations: readOnly,
    },
    ({ connectorId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(`${connectorPath}/{connectorId}`, {
            params: { path: { workspaceId, connectorId } },
          }),
        ),
      ),
  );
  server.registerTool(
    "list_imported_customers",
    {
      description:
        "Read imported customer records, preserved referrers and outstanding activation issues. Does not activate commissions or change billing.",
      inputSchema: { cursor: z.uuid().optional() },
      annotations: readOnly,
    },
    ({ cursor }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/migrations/customers", {
            params: { path: { workspaceId }, query: cursor ? { cursor } : {} },
          }),
        ),
      ),
  );
  registerSwitchTools(server, context);
  registerReviewTools(server, context);
}

function registerSwitchTools(server: McpServer, context: McpContext) {
  registerSwitchTool(server, context);
  registerConnectorActionTools(server, context);
}

function registerSwitchTool(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "switch_migration_source",
    {
      description:
        "Import the reviewed source snapshot after the owner approves its summary. Payouts stay held until source commissions and payouts are confirmed off after import. Unsupported records stay paused. Source changes require a new summary.",
      inputSchema: {
        connectorId: z.uuid(),
        fingerprint: z.string().min(1),
        commissionEmails: z
          .boolean()
          .default(true)
          .describe(
            "Whether affiliates are emailed when they earn. False to try the import out without affiliates hearing from us.",
          ),
        confirmSourceStopped: z.literal(true).optional(),
      },
      annotations: changes,
    },
    ({ connectorId, fingerprint, commissionEmails, confirmSourceStopped }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${connectorPath}/{connectorId}/switch`, {
            params: { path: { workspaceId, connectorId } },
            body: {
              fingerprint,
              commissionEmails,
              ...(confirmSourceStopped ? { confirmSourceStopped } : {}),
            },
          }),
        ),
      ),
  );
}

function registerConnectorActionTools(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "confirm_migration_source_stopped",
    {
      description:
        "Record the owner's explicit confirmation that source commission processing and payouts are off after import. Clears this source's payout hold. Other source holds and unverified balances remain held.",
      inputSchema: { connectorId: z.uuid(), confirmed: z.literal(true) },
      annotations: changes,
    },
    ({ connectorId, confirmed }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${connectorPath}/{connectorId}/source-stopped`, {
            params: { path: { workspaceId, connectorId } },
            body: { confirmed },
          }),
        ),
      ),
  );
  server.registerTool(
    "retry_migration_connector",
    {
      description:
        "Resume a failed migration from its saved position after resolving the reported issue.",
      inputSchema: { connectorId: z.uuid() },
      annotations: changes,
    },
    ({ connectorId }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${connectorPath}/{connectorId}/retry`, {
            params: { path: { workspaceId, connectorId } },
          }),
        ),
      ),
  );
  server.registerTool(
    "restart_migration_connector",
    {
      description:
        "Start a migration over before the switch: forgets what was read and confirmed and reads the source account again. Refused after the switch; use retry_migration_connector then.",
      inputSchema: { connectorId: z.uuid() },
      annotations: destructive,
    },
    ({ connectorId }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${connectorPath}/{connectorId}/restart`, {
            params: { path: { workspaceId, connectorId } },
          }),
        ),
      ),
  );
  server.registerTool(
    "delete_migration_connector",
    {
      description:
        "Delete a migration before the switch, with everything it read, as if the source had never been connected. Refused after the switch.",
      inputSchema: { connectorId: z.uuid() },
      annotations: destructive,
    },
    ({ connectorId }) =>
      apiResult(async () => {
        await dataOrThrow(
          api.DELETE(`${connectorPath}/{connectorId}`, {
            params: { path: { workspaceId, connectorId } },
          }),
        );
        return { deleted: connectorId };
      }),
  );
}

function registerReviewTools(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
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
      annotations: changes,
    },
    ({ connectorId, ...body }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${connectorPath}/{connectorId}/programs`, {
            params: { path: { workspaceId, connectorId } },
            body,
          }),
        ),
      ),
  );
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
      annotations: changes,
    },
    ({ connectorId, ...body }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(`${connectorPath}/{connectorId}/terms`, {
            params: { path: { workspaceId, connectorId } },
            body,
          }),
        ),
      ),
  );
}
