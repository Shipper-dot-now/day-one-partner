import { member } from "@dop/db";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  addMember,
  createWorkspace,
  signUp,
  type TestApp,
  WEB_URL,
} from "./harness.ts";
import { asUser, newProgram, parsed } from "./programs.ts";

export const MCP_URL = new URL("/v1/mcp", WEB_URL);

/**
 * A workspace with one program, "Acme Partners", and an API key made by
 * its owner, or by an admin since demoted to member.
 */
export async function workspaceWithKey(
  t: TestApp,
  role: "owner" | "member" = "owner",
) {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const { slug } = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram({ name: "Acme Partners" })),
    ),
    z.object({ slug: z.string() }),
  );
  const keyOwner =
    role === "owner"
      ? cookie
      : await addMember(t, {
          workspaceId,
          email: `member-${crypto.randomUUID()}@x.test`,
          role: "admin",
        });
  const { key } = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/api-keys`,
      asUser(keyOwner, "POST", { name: "Agent" }),
    ),
    z.object({ key: z.string() }),
  );
  if (role === "member") {
    // Demoted after making the key: the key follows the role it has now.
    await t.deps.db
      .update(member)
      .set({ role: "member" })
      .where(
        and(eq(member.organizationId, workspaceId), eq(member.role, "admin")),
      );
  }
  return { workspaceId, key, cookie, slug };
}

/**
 * An MCP client as Claude Code or Cursor runs it, over real HTTP. Add it
 * to `clients` so the test file can close it afterwards.
 */
export async function connectAgent(
  t: TestApp,
  input: { key: string; clients: Client[] },
) {
  const transport = new StreamableHTTPClientTransport(MCP_URL, {
    requestInit: { headers: { Authorization: `Bearer ${input.key}` } },
    fetch: async (url, init) => t.app.fetch(new Request(url, init)),
  });
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  // Its `sessionId` getter may be undefined, which the SDK's own Transport
  // type doesn't allow under exactOptionalPropertyTypes.
  await client.connect(transport as Transport);
  input.clients.push(client);
  return client;
}

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

export const textOf = (result: ToolResult) =>
  z.array(z.object({ text: z.string() })).parse(result.content)[0]?.text ?? "";

/** A tool's JSON answer; fails the test when the tool reported an error. */
export async function callJson(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(`${name} failed: ${textOf(result)}`);
  return JSON.parse(textOf(result));
}
