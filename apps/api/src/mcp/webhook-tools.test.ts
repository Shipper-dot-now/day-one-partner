import { resetDatabase } from "@dop/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { z } from "zod";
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

const Created = z.object({
  endpoint: z.object({ id: z.uuid(), eventTypes: z.array(z.string()) }),
  secret: z.string(),
});

describe("MCP webhook tools", () => {
  it("creates, tests, lists, changes and deletes an endpoint", async () => {
    const { key } = await workspaceWithKey(t);
    const client = await connectAgent(t, { key, clients });
    const created = Created.parse(
      await callJson(client, "create_webhook", {
        url: "https://hooks.example.com/zap",
        eventTypes: ["commission.created"],
      }),
    );
    expect(created.secret).toMatch(/^whsec_/);
    const endpointId = created.endpoint.id;

    const listed = JSON.stringify(await callJson(client, "list_webhooks"));
    expect(listed).toContain(endpointId);
    expect(listed).not.toContain(created.secret);

    const test = await callJson(client, "send_test_webhook", { endpointId });
    expect(test).toMatchObject({
      eventType: "webhook.test",
      status: "pending",
    });
    expect(
      await callJson(client, "list_webhook_deliveries", { endpointId }),
    ).toMatchObject({ deliveries: [{ eventType: "webhook.test" }] });

    expect(
      await callJson(client, "update_webhook", { endpointId, enabled: false }),
    ).toMatchObject({ enabled: false, eventTypes: ["commission.created"] });
    expect(await callJson(client, "delete_webhook", { endpointId })).toEqual({
      endpointId,
      deleted: true,
    });

    const refused = await client.callTool({
      name: "create_webhook",
      arguments: { url: "http://localhost:4000/hook" },
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/422.*https/);
  });

  it("refuses a member's agent", async () => {
    const { key } = await workspaceWithKey(t, "member");
    const client = await connectAgent(t, { key, clients });
    const result = await client.callTool({ name: "list_webhooks" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/403/);
  });
});
