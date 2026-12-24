import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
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
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const Created = z.object({ key: z.string() });

async function keyFor(slug: string) {
  const email = `owner-${crypto.randomUUID()}@x.test`;
  const cookie = await signUp(t.app, email, "Olu Owner");
  const workspaceId = await createWorkspace(t.app, cookie, slug);
  const { key } = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/api-keys`,
      asUser(cookie, "POST", { name: "Zapier" }),
    ),
    Created,
  );
  return { key, email, workspaceId };
}

const whoami = (authorization?: string) =>
  t.app.request("/v1/credential", {
    headers: authorization ? { Authorization: authorization } : {},
  });

describe("GET /v1/credential", () => {
  it("names the workspace and member a key acts as", async () => {
    const { key, email, workspaceId } = await keyFor("acme-partners");
    const res = await whoami(`Bearer ${key}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      kind: "api_key",
      workspace: { id: workspaceId, name: "acme-partners" },
      user: { name: "Olu Owner", email },
    });
  });

  it("refuses a missing, malformed or unknown key", async () => {
    for (const header of [
      undefined,
      "Basic abc",
      "Bearer dop_api_notarealkey",
      "Bearer",
    ]) {
      const res = await whoami(header);
      expect(res.status, String(header)).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_api_key" });
    }
  });

  it("ignores a browser session: only a credential counts", async () => {
    const cookie = await signUp(t.app, "c@x.test", "Cam Cookie");
    const res = await t.app.request("/v1/credential", asUser(cookie, "GET"));
    expect(res.status).toBe(401);
  });
});
