import { programs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { pngOf } from "../test/files.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import {
  callJson,
  connectAgent,
  textOf,
  workspaceWithKey,
} from "../test/mcp.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

async function programOf(workspaceId: string) {
  const [program] = await t.deps.db
    .select({ id: programs.id })
    .from(programs)
    .where(eq(programs.workspaceId, workspaceId));
  return program?.id ?? "";
}

describe("MCP file tools", () => {
  it("adds, lists, renames and removes a banner", async () => {
    const { workspaceId, key } = await workspaceWithKey(t);
    const programId = await programOf(workspaceId);
    const client = await connectAgent(t, { key, clients });

    const added = (await callJson(client, "add_program_file", {
      programId,
      fileName: "square.png",
      data: pngOf(250, 250).toString("base64"),
    })) as { id: string; url: string };
    expect(added).toMatchObject({ name: "square", width: 250, height: 250 });
    expect((await t.app.request(added.url)).status).toBe(200);

    await callJson(client, "rename_program_file", {
      programId,
      fileId: added.id,
      name: "Square banner",
    });
    expect(
      await callJson(client, "list_program_files", { programId }),
    ).toMatchObject({ files: [{ id: added.id, name: "Square banner" }] });

    expect(
      await callJson(client, "delete_program_file", {
        programId,
        fileId: added.id,
      }),
    ).toEqual({ fileId: added.id, removed: true });
    expect((await t.app.request(added.url)).status).toBe(404);
  });

  it("passes on why a file can't be stored", async () => {
    const { workspaceId, key } = await workspaceWithKey(t);
    const client = await connectAgent(t, { key, clients });
    const result = await client.callTool({
      name: "add_program_file",
      arguments: {
        programId: await programOf(workspaceId),
        fileName: "logo.svg",
        data: Buffer.from("<svg/>").toString("base64"),
      },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("422");
    expect(textOf(result)).toContain("PNG, JPEG, WebP, GIF, PDF or zip");
  });

  it("refuses changes from a member's key", async () => {
    const { workspaceId, key } = await workspaceWithKey(t, "member");
    const client = await connectAgent(t, { key, clients });
    const result = await client.callTool({
      name: "add_program_file",
      arguments: {
        programId: await programOf(workspaceId),
        fileName: "b.png",
        data: pngOf(10, 10).toString("base64"),
      },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("403");
  });
});
