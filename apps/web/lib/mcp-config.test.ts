import { describe, expect, it } from "vitest";
import { KEY_PLACEHOLDER, mcpClients, mcpUrl } from "./mcp-config";

const url = mcpUrl("https://app.dayonepartner.com");

describe("MCP client setup", () => {
  it("points every client at /v1/mcp with the key as a bearer token", () => {
    expect(url).toBe("https://app.dayonepartner.com/v1/mcp");
    const clients = mcpClients({ url, key: "dop_api_abc" });
    for (const client of clients.filter((c) => c.id !== "claude-ai")) {
      expect(client.snippet).toContain(url);
      expect(client.snippet).toContain("Bearer dop_api_abc");
    }
    expect(clients.find((c) => c.id === "claude-code")?.snippet).toBe(
      `claude mcp add --transport http day-one-partner ${url} --header "Authorization: Bearer dop_api_abc"`,
    );
  });

  it("writes valid config files in each client's own shape", () => {
    const clients = mcpClients({ url, key: "dop_api_abc" });
    const config = (id: string) =>
      JSON.parse(clients.find((c) => c.id === id)?.snippet ?? "null");
    expect(config("cursor")).toEqual({
      mcpServers: {
        "day-one-partner": {
          url,
          headers: { Authorization: "Bearer dop_api_abc" },
        },
      },
    });
    expect(config("vscode")).toEqual({
      servers: {
        "day-one-partner": {
          type: "http",
          url,
          headers: { Authorization: "Bearer dop_api_abc" },
        },
      },
    });
  });

  it("leaves a placeholder until a key is created", () => {
    for (const client of mcpClients({ url })) {
      if (client.id === "claude-ai") continue;
      expect(client.snippet).toContain(`Bearer ${KEY_PLACEHOLDER}`);
    }
  });

  it("gives chat apps only the address: they sign in instead of a key", () => {
    const chat = mcpClients({ url, key: "dop_api_abc" })[0];
    expect(chat).toMatchObject({ id: "claude-ai", snippet: url });
  });
});
