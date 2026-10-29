/** Stands in for the key until one is created on the page. */
export const KEY_PLACEHOLDER = "YOUR_API_KEY";

/** The name agents list the server under. */
const SERVER_NAME = "day-one-partner";

/** The MCP server's address: the API's /v1/mcp, on the dashboard's origin. */
export function mcpUrl(origin: string): string {
  return `${origin}/v1/mcp`;
}

export type McpClient = {
  id: "claude-ai" | "claude-code" | "cursor" | "vscode" | "other";
  label: string;
  /** Where the snippet goes, in a few words. */
  where: string;
  snippet: string;
};

/**
 * How to add the server to each agent. Chat apps connect by signing in
 * (OAuth) with just the address; coding tools send an API key, filled in
 * when there is one, as a bearer token on each request.
 */
export function mcpClients(input: { url: string; key?: string }): McpClient[] {
  const key = input.key ?? KEY_PLACEHOLDER;
  const authorization = `Bearer ${key}`;
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  return [
    {
      id: "claude-ai",
      label: "Claude.ai / ChatGPT",
      where:
        "Add a custom connector with this address, then sign in here and pick the workspace. No key needed.",
      snippet: input.url,
    },
    {
      id: "claude-code",
      label: "Claude Code",
      where: "Run this in your app's folder.",
      snippet: `claude mcp add --transport http ${SERVER_NAME} ${input.url} --header "Authorization: ${authorization}"`,
    },
    {
      id: "cursor",
      label: "Cursor",
      where: "Add this to .cursor/mcp.json in your app's folder.",
      snippet: json({
        mcpServers: {
          [SERVER_NAME]: {
            url: input.url,
            headers: { Authorization: authorization },
          },
        },
      }),
    },
    {
      id: "vscode",
      label: "VS Code",
      where: "Add this to .vscode/mcp.json in your app's folder.",
      snippet: json({
        servers: {
          [SERVER_NAME]: {
            type: "http",
            url: input.url,
            headers: { Authorization: authorization },
          },
        },
      }),
    },
    {
      id: "other",
      label: "Other",
      where: "Any MCP client that supports Streamable HTTP and custom headers.",
      snippet: `URL: ${input.url}\nHeader: Authorization: ${authorization}`,
    },
  ];
}
