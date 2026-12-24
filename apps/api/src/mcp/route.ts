import { createApiClient } from "@dop/api-client";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CfWorkerJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/cfworker";
import { Hono } from "hono";
import { type BearerDeps, checkBearer } from "../auth/bearer.ts";
import type { AppEnv } from "../context.ts";
import { registerAffiliateTools } from "./affiliate-tools.ts";
import { registerAnnouncementTools } from "./announcement-tools.ts";
import { registerBalanceUpdateTools } from "./balance-update-tools.ts";
import { registerCommissionTools } from "./commission-tools.ts";
import { discoveryRoutes, resourceMetadataUrl } from "./discovery.ts";
import { registerExportTools } from "./export-tools.ts";
import { registerFileTools } from "./file-tools.ts";
import { registerImportReviewTools } from "./import-review-tools.ts";
import { serverInstructions } from "./instructions.ts";
import { registerIntegrationTools } from "./integration-tools.ts";
import { registerMigrationTools } from "./migration-tools.ts";
import { registerPayoutTools } from "./payout-tools.ts";
import { registerProgramTools } from "./program-tools.ts";
import { registerPromoTools } from "./promo-tools.ts";
import { type McpContext, registerSetupTools } from "./setup-tools.ts";
import { registerWebhookTools } from "./webhook-tools.ts";

/** Hands a request to the API itself, in process. */
export type ApiFetch = (request: Request) => Response | Promise<Response>;

/** The server for one request, scoped to the key's workspace. */
export function createMcpServer(context: McpContext) {
  const server = new McpServer(
    { name: "day-one-partner", version: "1.0.0" },
    {
      // Ajv, the default, compiles schemas with `new Function`, which
      // Workers refuse.
      jsonSchemaValidator: new CfWorkerJsonSchemaValidator(),
      instructions: serverInstructions,
    },
  );
  registerSetupTools(server, context);
  registerProgramTools(server, context);
  registerAffiliateTools(server, context);
  registerCommissionTools(server, context);
  registerPayoutTools(server, context);
  registerMigrationTools(server, context);
  registerBalanceUpdateTools(server, context);
  registerWebhookTools(server, context);
  registerPromoTools(server, context);
  registerFileTools(server, context);
  registerIntegrationTools(server, context);
  registerImportReviewTools(server, context);
  registerExportTools(server, context);
  registerAnnouncementTools(server, context);
  return server;
}

/**
 * The MCP server at /v1/mcp, for AI agents: Streamable HTTP, stateless and
 * answering in JSON, so any Worker can take any request. An API key or an
 * OAuth access token (agent-oauth.ts) both signs the agent in and picks the
 * workspace. Each tool calls the API's own routes with that credential, so
 * it gets the same permission checks, validation and rate limit as any
 * other call.
 */
export function mcpRoutes(deps: BearerDeps, fetchApi: ApiFetch) {
  return new Hono<AppEnv>()
    .post("/v1/mcp", async (c) => {
      const authorization = c.req.header("authorization") ?? "";
      const check = await checkBearer(deps, authorization);
      if (!check.ok && check.status === 429) {
        c.header("Retry-After", String(check.retryAfter));
        return c.json({ error: "rate_limited" }, 429);
      }
      if (!check.ok) {
        // Sends OAuth clients to the metadata that says how to sign in.
        c.header(
          "WWW-Authenticate",
          `Bearer resource_metadata="${resourceMetadataUrl(deps.urls.web)}"`,
        );
        return c.json({ error: "invalid_token" }, 401);
      }
      const headers = {
        authorization,
        "x-request-id": c.get("requestId"),
      };
      const server = createMcpServer({
        api: createApiClient({
          baseUrl: deps.urls.web,
          headers,
          fetch: async (request) => fetchApi(request),
        }),
        workspaceId: check.credential.workspaceId,
        webUrl: deps.urls.web,
      });
      // No sessionIdGenerator: stateless.
      const transport = new WebStandardStreamableHTTPServerTransport({
        enableJsonResponse: true,
      });
      await server.connect(transport);
      try {
        return await transport.handleRequest(c.req.raw);
      } finally {
        await server.close();
      }
    })
    .on(["GET", "DELETE"], "/v1/mcp", (c) => {
      // No server-sent events or sessions to open or end: every answer
      // comes back on its POST.
      c.header("Allow", "POST");
      return c.json({ error: "method_not_allowed" }, 405);
    })
    .route("/", discoveryRoutes(deps));
}
