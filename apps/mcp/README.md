# Day One Partner MCP server

This local stdio server gives AI coding tools the integration skill and read-only setup information for one workspace. It uses the existing API and its workspace permissions.

From the repository root, install dependencies with `pnpm install`. Configure an MCP client to run `node` with the absolute path to `apps/mcp/src/index.ts`. Node 24.11 or newer is required. For example:

```json
{
  "mcpServers": {
    "day-one-partner": {
      "command": "node",
      "args": ["/absolute/path/day-one-partner/apps/mcp/src/index.ts"],
      "env": {
        "DOP_API_URL": "https://your-dashboard.example",
        "DOP_WEB_URL": "https://your-dashboard.example",
        "DOP_WORKSPACE_ID": "your-workspace-id"
      }
    }
  }
}
```

Use your actual dashboard origin. The dashboard proxies API requests. For local development, the API origin is `http://localhost:3001` and the web origin is `http://localhost:3000`.

The instructions come from [the installable setup skill](../../skills/day-one-partner-setup/SKILL.md), which can also be copied into a client application without running this server.

The `setup_guide` resource at `day-one-partner://setup/guide` and `get_setup_guide` tool work without a session. To enable `list_programs` and `get_setup_status`, supply `DOP_SESSION_COOKIE` through your MCP client's protected environment configuration. Its value is the Cookie header for an existing signed-in Better Auth session. Treat it as a password: keep it out of source control, prompts and logs. Expired sessions must be replaced by signing in again. The server does not support API keys or a separate login flow.

`list_programs` returns the configured workspace's programs. `get_setup_status` returns its Stripe connection and tracker URL/key; it does not check whether the company's application sends referrals correctly. Follow the guide's browser and Stripe test steps to verify that integration.

The server makes GET requests only. Workspace selection comes from configuration and cannot be changed by a tool call. HTTPS is required except for loopback development URLs. API redirects are refused, and failed requests return a generic error without credentials or response bodies. stdout carries MCP messages; startup errors go to stderr.

Run checks with `pnpm --filter @dop/mcp typecheck` and `pnpm --filter @dop/mcp test`.
