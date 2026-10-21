import { aiCredentials } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { AiProviderList } from "../migrations/ai-provider-json.ts";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  vi.unstubAllGlobals();
  await resetDatabase(t.databaseUrl);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await t.close();
});
async function setup() {
  const cookie = await signUp(t.app, "owner@ai.test");
  const workspaceId = await createWorkspace(t.app, cookie, "ai-imports");
  return {
    cookie,
    workspaceId,
    path: `/v1/workspaces/${workspaceId}/migrations/ai/providers`,
  };
}
function mockProvider(status = 200) {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      Response.json(
        { data: [{ id: "gpt-review", name: "Review" }, { id: "image-model" }] },
        { status },
      ),
    );
  vi.stubGlobal("fetch", request);
  return request;
}
it("verifies before storing encrypted keys and never returns a credential", async () => {
  const ctx = await setup();
  const request = mockProvider();
  const response = await t.app.request(
    ctx.path,
    asUser(ctx.cookie, "POST", {
      provider: "openai",
      apiKey: "company-private-key",
    }),
  );
  const text = await response.text();
  expect(response.status).toBe(200);
  expect(text).not.toContain("company-private-key");
  expect(request).toHaveBeenCalledWith(
    "https://api.openai.com/v1/models",
    expect.objectContaining({ redirect: "error" }),
  );
  const [stored] = await t.deps.db.select().from(aiCredentials);
  expect(stored?.apiKeyCiphertext).not.toContain("company-private-key");
  expect(t.cipher.decrypt(stored?.apiKeyCiphertext ?? "")).toBe(
    "company-private-key",
  );
  expect(AiProviderList.parse(JSON.parse(text)).providers[0]?.isDefault).toBe(
    true,
  );
});
it("preserves the saved key when a replacement is rejected", async () => {
  const ctx = await setup();
  mockProvider();
  await t.app.request(
    ctx.path,
    asUser(ctx.cookie, "POST", { provider: "openai", apiKey: "original-key" }),
  );
  mockProvider(401);
  const rejected = await t.app.request(
    ctx.path,
    asUser(ctx.cookie, "POST", { provider: "openai", apiKey: "bad-key" }),
  );
  expect(rejected.status).toBe(502);
  expect(await rejected.json()).toMatchObject({ error: "key_rejected" });
  const [stored] = await t.deps.db.select().from(aiCredentials);
  expect(t.cipher.decrypt(stored?.apiKeyCiphertext ?? "")).toBe("original-key");
});
it("switches default and disconnects without falling back to an unrelated key", async () => {
  const ctx = await setup();
  mockProvider();
  for (const provider of ["openai", "anthropic"])
    await t.app.request(
      ctx.path,
      asUser(ctx.cookie, "POST", { provider, apiKey: `${provider}-key` }),
    );
  const changed = await parsed(
    t.app.request(`${ctx.path}/anthropic`, asUser(ctx.cookie, "PUT")),
    AiProviderList,
  );
  expect(
    changed.providers.filter((row) => row.isDefault).map((row) => row.provider),
  ).toEqual(["anthropic"]);
  const removed = await parsed(
    t.app.request(`${ctx.path}/anthropic`, asUser(ctx.cookie, "DELETE")),
    AiProviderList,
  );
  expect(removed.providers.map((row) => row.provider)).toEqual(["openai"]);
  expect(removed.providers[0]?.isDefault).toBe(true);
  await t.app.request(`${ctx.path}/openai`, asUser(ctx.cookie, "DELETE"));
  const empty = await parsed(
    t.app.request(ctx.path, asUser(ctx.cookie, "GET")),
    AiProviderList,
  );
  expect(empty.providers).toEqual([]);
});
it("keeps connection access inside the workspace and blocks members", async () => {
  const ctx = await setup();
  const request = mockProvider();
  const memberCookie = await addMember(t, {
    workspaceId: ctx.workspaceId,
    email: "member@ai.test",
    role: "member",
  });
  expect(
    (await t.app.request(ctx.path, asUser(memberCookie, "GET"))).status,
  ).toBe(403);
  const outsider = await signUp(t.app, "outsider@ai.test");
  expect(
    (
      await t.app.request(
        ctx.path,
        asUser(outsider, "POST", {
          provider: "openai",
          apiKey: "outsider-key",
        }),
      )
    ).status,
  ).toBe(404);
  expect(request).not.toHaveBeenCalled();
});
it("uses only this workspace's saved key for model discovery and mapping", async () => {
  const ctx = await setup();
  const request = mockProvider();
  await t.app.request(
    ctx.path,
    asUser(ctx.cookie, "POST", { provider: "openai", apiKey: "workspace-key" }),
  );
  const base = `/v1/workspaces/${ctx.workspaceId}/migrations`;
  const models = await t.app.request(
    `${base}/ai/models`,
    asUser(ctx.cookie, "POST", { provider: "openai", useSavedKey: true }),
  );
  expect(await models.json()).toEqual({
    models: [{ id: "gpt-review", name: "Review" }],
  });
  request.mockResolvedValueOnce(
    Response.json({
      output: [
        {
          type: "message",
          content: [
            {
              type: "output_text",
              text: '{"mapping":[{"field":"id","header":"source_id"}]}',
            },
          ],
        },
      ],
    }),
  );
  const mapping = await t.app.request(
    `${base}/mapping`,
    asUser(ctx.cookie, "POST", {
      provider: "openai",
      useSavedKey: true,
      model: "gpt-review",
      kind: "promoters",
      headers: ["source_id"],
    }),
  );
  expect(await mapping.json()).toEqual({ mapping: { id: "source_id" } });
  expect(request.mock.calls.at(-1)?.[1]?.headers).toMatchObject({
    authorization: "Bearer workspace-key",
  });
  const secondId = await createWorkspace(t.app, ctx.cookie, "other-ai-imports");
  const missing = await t.app.request(
    `/v1/workspaces/${secondId}/migrations/ai/models`,
    asUser(ctx.cookie, "POST", { provider: "openai", useSavedKey: true }),
  );
  expect(await missing.json()).toMatchObject({ error: "key_not_connected" });
});
it.each([402, 429, 503])(
  "returns safe actionable errors for provider status %i",
  async (status) => {
    const ctx = await setup();
    mockProvider(status);
    const response = await t.app.request(
      ctx.path,
      asUser(ctx.cookie, "POST", { provider: "openai", apiKey: "private-key" }),
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: status === 503 ? "provider_unavailable" : "quota_or_rate_limit",
    });
    expect(await t.deps.db.select().from(aiCredentials)).toEqual([]);
  },
);

it("reads file headers before normalization and rejects oversized batches", async () => {
  const ctx = await setup();
  const path = `/v1/workspaces/${ctx.workspaceId}/migrations/columns`;
  const body = {
    source: "firstpromoter",
    kind: "customers",
    format: "csv",
    content: "uid,promoter_email\n123,affiliate@example.test",
  };
  const response = await t.app.request(path, asUser(ctx.cookie, "POST", body));
  expect(await response.json()).toEqual({
    headers: ["uid", "promoter_email"],
    records: 1,
  });
  const large = await t.app.request(
    path,
    asUser(ctx.cookie, "POST", {
      ...body,
      content: `uid,promoter_email\n${Array.from({ length: 501 }, (_, i) => `${i},affiliate@example.test`).join("\n")}`,
    }),
  );
  expect(large.status).toBe(409);
  expect(await large.json()).toMatchObject({ error: "invalid_export" });
});
it("rejects ambiguous or missing credentials before contacting a provider", async () => {
  const ctx = await setup();
  const request = mockProvider();
  const path = `/v1/workspaces/${ctx.workspaceId}/migrations/ai/models`;
  for (const selection of [
    { provider: "openai" },
    { provider: "openai", apiKey: "key", useSavedKey: true },
  ])
    expect(
      (await t.app.request(path, asUser(ctx.cookie, "POST", selection))).status,
    ).toBe(400);
  expect(request).not.toHaveBeenCalled();
});
