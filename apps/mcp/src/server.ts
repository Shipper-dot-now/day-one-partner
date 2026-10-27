import { readFile } from "node:fs/promises";
import { ApiError, createApiClient, dataOrThrow } from "@dop/api-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { registerConnectorTools } from "./connector-tools.ts";
import { registerCustomerTool } from "./customer-tool.ts";
import type { McpConfig } from "./env.ts";

const guideUri = "day-one-partner://setup/guide";
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: true,
};

function textResult(value: string): CallToolResult {
  return { content: [{ type: "text", text: value }] };
}

async function apiResult(run: () => Promise<object>): Promise<CallToolResult> {
  try {
    return textResult(JSON.stringify(await run()));
  } catch (error) {
    const message =
      error instanceof ApiError
        ? `Day One Partner API returned ${error.status}. Check workspace membership and session expiry.`
        : "Day One Partner API request failed. Check server configuration and connectivity.";
    return { ...textResult(message), isError: true };
  }
}

export function createSetupServer(
  config: McpConfig,
  request: typeof fetch = fetch,
) {
  const server = new McpServer({ name: "day-one-partner", version: "0.1.0" });
  const guide = () =>
    readFile(
      new URL(
        "../../../skills/day-one-partner-setup/SKILL.md",
        import.meta.url,
      ),
      "utf8",
    );
  server.registerResource(
    "setup_guide",
    guideUri,
    {
      description:
        "Integration instructions for Day One Partner tracking and Stripe attribution",
      mimeType: "text/markdown",
    },
    async () => ({
      contents: [
        { uri: guideUri, mimeType: "text/markdown", text: await guide() },
      ],
    }),
  );
  server.registerTool(
    "get_setup_guide",
    {
      description:
        "Read integration instructions before changing a company's application.",
      inputSchema: {},
      annotations,
    },
    async () => textResult(await guide()),
  );
  if (config.DOP_SESSION_COOKIE) registerApiTools({ server, config, request });
  return server;
}

function registerApiTools({
  server,
  config,
  request,
}: {
  server: McpServer;
  config: McpConfig;
  request: typeof fetch;
}) {
  const client = createApiClient({
    baseUrl: config.DOP_API_URL,
    headers: { cookie: config.DOP_SESSION_COOKIE ?? "" },
    // Refuse redirects so a session cookie never follows an API redirect.
    fetch: (input) =>
      request(
        new Request(input, {
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        }),
      ),
  });
  registerCustomerTool(server, client, config.DOP_WORKSPACE_ID);
  registerConnectorTools(server, client, config);
  const params = { path: { workspaceId: config.DOP_WORKSPACE_ID } };
  server.registerTool(
    "list_programs",
    {
      description: "List affiliate programs in the configured workspace.",
      inputSchema: {},
      annotations,
    },
    () =>
      apiResult(() =>
        dataOrThrow(
          client.GET("/v1/workspaces/{workspaceId}/programs", { params }),
        ),
      ),
  );
  server.registerTool(
    "get_setup_status",
    {
      description:
        "Read Stripe connection and tracker configuration. This does not verify the company's deployed integration.",
      inputSchema: {},
      annotations,
    },
    () =>
      apiResult(async () => ({
        workspaceId: config.DOP_WORKSPACE_ID,
        tracker: {
          src: `${config.DOP_WEB_URL}/t.js`,
          dataKey: config.DOP_WORKSPACE_ID,
        },
        stripe: await dataOrThrow(
          client.GET("/v1/workspaces/{workspaceId}/stripe", { params }),
        ),
      })),
  );
}
