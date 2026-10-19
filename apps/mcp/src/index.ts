import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { McpEnv } from "./env.ts";
import { createSetupServer } from "./server.ts";

const parsed = McpEnv.safeParse(process.env);
if (!parsed.success) {
  // stdout belongs to the MCP protocol. Never print environment values.
  process.stderr.write(
    "Invalid MCP configuration. Check DOP_API_URL, DOP_WEB_URL and DOP_WORKSPACE_ID.\n",
  );
  process.exit(1);
}
try {
  await createSetupServer(parsed.data).connect(new StdioServerTransport());
} catch {
  process.stderr.write("Day One Partner MCP server could not start.\n");
  process.exitCode = 1;
}
