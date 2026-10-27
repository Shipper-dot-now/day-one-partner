import { ApiError, type createApiClient, dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function registerCustomerTool(
  server: McpServer,
  client: ReturnType<typeof createApiClient>,
  workspaceId: string,
) {
  server.registerTool(
    "list_imported_customers",
    {
      description:
        "Read imported customer records, preserved referrers and outstanding activation issues in the configured workspace. Does not activate commissions or change billing.",
      inputSchema: { cursor: z.uuid().optional() },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async ({ cursor }) => {
      try {
        const result = await dataOrThrow(
          client.GET("/v1/workspaces/{workspaceId}/migrations/customers", {
            params: { path: { workspaceId }, query: cursor ? { cursor } : {} },
          }),
        );
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (error) {
        const text =
          error instanceof ApiError
            ? `Day One Partner API returned ${error.status}. Check workspace membership and session expiry.`
            : "Day One Partner API request failed. Check server configuration and connectivity.";
        return { content: [{ type: "text", text }], isError: true };
      }
    },
  );
}
