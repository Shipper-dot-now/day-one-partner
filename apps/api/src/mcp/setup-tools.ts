import { type ApiClient, dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { apiResult, readOnly, textResult } from "./result.ts";
import { setupGuide } from "./setup-guide.ts";

/** What every tool works with: the key's workspace, through the API. */
export type McpContext = {
  api: ApiClient;
  workspaceId: string;
  /** The dashboard's origin, for the tracker and links to its pages. */
  webUrl: string;
};

const guideUri = "day-one-partner://setup/guide";

/** The setup guide, the workspace's setup state and its programs. */
export function registerSetupTools(server: McpServer, context: McpContext) {
  const { api, workspaceId, webUrl } = context;
  const params = { path: { workspaceId } };
  server.registerResource(
    "setup_guide",
    guideUri,
    {
      description:
        "Integration instructions for Day One Partner tracking and Stripe attribution",
      mimeType: "text/markdown",
    },
    () => ({
      contents: [
        { uri: guideUri, mimeType: "text/markdown", text: setupGuide },
      ],
    }),
  );
  server.registerTool(
    "get_setup_guide",
    {
      description:
        "Read integration instructions before changing a company's application.",
      inputSchema: {},
      annotations: readOnly,
    },
    () => textResult(setupGuide),
  );
  server.registerTool(
    "get_setup_status",
    {
      description:
        "Read the workspace's tracker script, Stripe connection and the dashboard pages for setup steps only a person can do. This does not verify the company's deployed integration.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(async () => {
        const dashboard = `${webUrl}/workspaces/${workspaceId}`;
        return {
          workspaceId,
          tracker: { src: `${webUrl}/t.js`, dataKey: workspaceId },
          stripe: await dataOrThrow(
            api.GET("/v1/workspaces/{workspaceId}/stripe", { params }),
          ),
          pages: {
            connectStripe: `${dashboard}/settings/stripe`,
            importFromAnotherPlatform: `${dashboard}/migrations`,
            tracking: `${dashboard}/tracking`,
          },
        };
      }),
  );
  server.registerTool(
    "list_programs",
    {
      description: "List the workspace's affiliate programs and their terms.",
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(() =>
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/programs", { params }),
        ),
      ),
  );
}
