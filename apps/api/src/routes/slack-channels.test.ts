import { SLACK_URL_PROBLEM } from "@dop/core";
import { webhookEndpoints } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { z } from "@hono/zod-openapi";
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
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { callJson, connectAgent, workspaceWithKey } from "../test/mcp.ts";
import { asUser, parsed } from "../test/programs.ts";
import {
  CreatedWebhookEndpointJson,
  WebhookEndpointJson,
} from "../webhooks/json.ts";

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

const SLACK = "https://hooks.slack.com/services/T0001/B0002/secretPart123";
const MASKED = "https://hooks.slack.com/services/T0001/B0002/…";
const List = z.object({ endpoints: z.array(WebhookEndpointJson) });
const Refusal = z.object({
  error: z.string(),
  problems: z.array(z.string()),
});
const bodyOf = async (res: Response) => Refusal.parse(await res.json());

async function owner() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return { cookie, base: `/v1/workspaces/${workspaceId}/webhooks` };
}

const send = (
  o: { cookie: string; base: string },
  method: string,
  body: object,
  path = "",
) => t.app.request(`${o.base}${path}`, asUser(o.cookie, method, body));

describe("Slack channels", () => {
  it("adds a channel, keeping its address but never showing it whole", async () => {
    const o = await owner();
    const created = await parsed(
      send(o, "POST", {
        url: SLACK,
        kind: "slack",
        description: "#partners",
        eventTypes: ["affiliate.created", "commission.created"],
      }),
      CreatedWebhookEndpointJson,
    );
    expect(created.endpoint).toMatchObject({
      kind: "slack",
      url: MASKED,
      description: "#partners",
      enabled: true,
    });
    const [row] = await t.deps.db
      .select({ url: webhookEndpoints.url })
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, created.endpoint.id));
    expect(row?.url).toBe(SLACK);

    const { endpoints } = await parsed(
      t.app.request(o.base, asUser(o.cookie, "GET")),
      List,
    );
    expect(endpoints.map((each) => [each.kind, each.url])).toEqual([
      ["slack", MASKED],
    ]);
  });

  it("takes only Slack incoming webhook addresses for a channel", async () => {
    const o = await owner();
    for (const url of [
      "https://hooks.example.com/in",
      "https://hooks.slack.com/workflows/T1/A1/1/x",
      "http://hooks.slack.com/services/T1/B2/c3",
    ]) {
      const res = await send(o, "POST", { url, kind: "slack" });
      expect(res.status, url).toBe(422);
      expect((await bodyOf(res)).error).toBe("invalid_url");
    }
    const res = await send(o, "POST", {
      url: "https://hooks.example.com/in",
      kind: "slack",
    });
    expect((await bodyOf(res)).problems).toEqual([SLACK_URL_PROBLEM]);
    // A plain webhook is still any public https address.
    const plain = await send(o, "POST", {
      url: "https://hooks.example.com/in",
    });
    expect(plain.status).toBe(201);
    const { endpoint } = CreatedWebhookEndpointJson.parse(await plain.json());
    expect(endpoint.kind).toBe("webhook");
  });

  it("checks a changed address against the endpoint's kind", async () => {
    const o = await owner();
    const { endpoint } = await parsed(
      send(o, "POST", { url: SLACK, kind: "slack" }),
      CreatedWebhookEndpointJson,
    );
    const path = `/${endpoint.id}`;
    const bad = await send(
      o,
      "PATCH",
      { url: "https://hooks.example.com/in" },
      path,
    );
    expect(bad.status).toBe(422);
    const good = await parsed(
      send(
        o,
        "PATCH",
        { url: "https://hooks.slack.com/services/T9/B9/newSecret" },
        path,
      ),
      WebhookEndpointJson,
    );
    expect(good.url).toBe("https://hooks.slack.com/services/T9/B9/…");
    const missing = await send(
      o,
      "PATCH",
      { enabled: false },
      `/${crypto.randomUUID()}`,
    );
    expect(missing.status).toBe(404);
  });

  it("lets an agent add a channel", async () => {
    const { key } = await workspaceWithKey(t);
    const client = await connectAgent(t, { key, clients });
    const added = await callJson(client, "add_slack_channel", {
      url: SLACK,
      description: "#partners",
      eventTypes: ["payout.paid"],
    });
    expect(added).toMatchObject({
      kind: "slack",
      url: MASKED,
      eventTypes: ["payout.paid"],
    });
  });
});
