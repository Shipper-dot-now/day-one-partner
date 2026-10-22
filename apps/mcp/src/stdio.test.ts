import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, it } from "vitest";

async function withServer(
  respond: (request: IncomingMessage, response: ServerResponse) => void,
  run: (client: Client) => Promise<void>,
) {
  const api = createServer(respond);
  await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
  const address = api.address();
  if (!address || typeof address === "string") throw new Error("No API port");
  const client = new Client({ name: "http-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    env: {
      DOP_API_URL: `http://127.0.0.1:${address.port}`,
      DOP_WEB_URL: "http://localhost:3000",
      DOP_WORKSPACE_ID: "workspace-one",
      DOP_SESSION_COOKIE: "session=test-secret",
    },
    cwd: "/tmp",
    stderr: "pipe",
  });
  try {
    await client.connect(transport);
    await run(client);
  } finally {
    await client.close();
    api.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      api.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

it("calls workspace endpoints through a real stdio process and HTTP socket", async () => {
  const requests: { url: string; method: string; cookie: string }[] = [];
  await withServer(
    (request, response) => {
      requests.push({
        url: request.url ?? "",
        method: request.method ?? "",
        cookie: request.headers.cookie ?? "",
      });
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify(
          request.url?.endsWith("/programs")
            ? { programs: [] }
            : { connection: null },
        ),
      );
    },
    async (client) => {
      expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(
        [
          "get_setup_guide",
          "list_imported_customers",
          "list_programs",
          "get_setup_status",
        ],
      );
      const programs = await client.callTool({ name: "list_programs" });
      expect(programs.isError).not.toBe(true);
      expect(programs.content).toEqual([
        { type: "text", text: JSON.stringify({ programs: [] }) },
      ]);
      const status = await client.callTool({ name: "get_setup_status" });
      expect(status.isError).not.toBe(true);
      expect(status.content).toEqual([
        {
          type: "text",
          text: JSON.stringify({
            workspaceId: "workspace-one",
            tracker: {
              src: "http://localhost:3000/t.js",
              dataKey: "workspace-one",
            },
            stripe: { connection: null },
          }),
        },
      ]);
      expect(JSON.stringify([programs, status])).not.toContain("test-secret");
    },
  );
  expect(requests).toEqual([
    {
      url: "/v1/workspaces/workspace-one/programs",
      method: "GET",
      cookie: "session=test-secret",
    },
    {
      url: "/v1/workspaces/workspace-one/stripe",
      method: "GET",
      cookie: "session=test-secret",
    },
  ]);
});

it("refuses real HTTP redirects and redacts failed response bodies", async () => {
  const paths: string[] = [];
  await withServer(
    (request, response) => {
      paths.push(request.url ?? "");
      if (request.url?.endsWith("/programs")) {
        response.writeHead(302, { location: "/redirect-target" });
      } else {
        response.writeHead(403, { "content-type": "application/json" });
      }
      response.end(JSON.stringify({ error: "sensitive-response-body" }));
    },
    async (client) => {
      const redirect = await client.callTool({ name: "list_programs" });
      const forbidden = await client.callTool({ name: "get_setup_status" });
      expect(redirect.isError).toBe(true);
      expect(forbidden.isError).toBe(true);
      expect(JSON.stringify(forbidden)).toContain("403");
      expect(JSON.stringify([redirect, forbidden])).not.toContain(
        "sensitive-response-body",
      );
      expect(JSON.stringify([redirect, forbidden])).not.toContain(
        "test-secret",
      );
    },
  );
  expect(paths).toEqual([
    "/v1/workspaces/workspace-one/programs",
    "/v1/workspaces/workspace-one/stripe",
  ]);
});
