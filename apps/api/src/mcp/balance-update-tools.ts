import { dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { moneyNote } from "./inputs.ts";
import { apiResult, destructive, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const path =
  "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/balance-update";

/** Bringing an import's opening balances up to its current rules. */
export function registerBalanceUpdateTools(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "preview_balance_update",
    {
      description: `Preview updating an import's opening balances to the import's current rules: works out each imported affiliate's balance again (owed now, pending until the source's date, or held for review) and lists what would change, with a fingerprint. Writes nothing. Affiliates whose balances were released, reversed or paid out are left as they are. ${moneyNote} Owners and admins only.`,
      inputSchema: { connectorId: z.uuid() },
      annotations: readOnly,
    },
    ({ connectorId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(path, { params: { path: { workspaceId, connectorId } } }),
        ),
      ),
  );
  server.registerTool(
    "apply_balance_update",
    {
      description:
        "Apply a previewed balance update: reverses the changed affiliates' imported balances and writes the current rules' ones as new ledger entries, changing what they're owed. Pass the preview's exact fingerprint; refused if anything changed since that preview. Show the owner the preview and get their approval first. Owners and admins only.",
      inputSchema: {
        connectorId: z.uuid(),
        fingerprint: z.string().min(1).max(200),
      },
      annotations: destructive,
    },
    ({ connectorId, fingerprint }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(path, {
            params: { path: { workspaceId, connectorId } },
            body: { fingerprint },
          }),
        ),
      ),
  );
}
