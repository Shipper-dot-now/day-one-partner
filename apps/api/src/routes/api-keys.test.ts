import { apiKeys } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { hashApiKey, MAX_KEYS_PER_WORKSPACE } from "../api-keys/keys.ts";
import { BROWSER_ONLY_PROBLEM } from "../auth/bearer.ts";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const Created = z.object({
  key: z.string(),
  apiKey: z.object({ id: z.uuid(), start: z.string(), name: z.string() }),
});

async function owner() {
  const email = `owner-${crypto.randomUUID()}@x.test`;
  const cookie = await signUp(t.app, email, "Olu Owner");
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return { cookie, email, workspaceId };
}

function keys(workspaceId: string) {
  return `/v1/workspaces/${workspaceId}/api-keys`;
}

function createKey(cookie: string, workspaceId: string, name = "CLI") {
  return parsed(
    t.app.request(keys(workspaceId), asUser(cookie, "POST", { name })),
    Created,
  );
}

function withKey(key: string, method = "GET", body?: unknown): RequestInit {
  return {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

describe("API keys", () => {
  it("shows a key once, keeps only its hash and lists it by its start", async () => {
    const o = await owner();
    const { key, apiKey } = await createKey(o.cookie, o.workspaceId);
    expect(key).toMatch(/^dop_api_[A-Za-z0-9_-]{43}$/);
    expect(key.startsWith(apiKey.start)).toBe(true);

    const [row] = await t.deps.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.id, apiKey.id));
    expect(row?.keyHash).toBe(hashApiKey(key));
    expect(JSON.stringify(row)).not.toContain(key);

    const list = await t.app.request(
      keys(o.workspaceId),
      asUser(o.cookie, "GET"),
    );
    const body = await list.json();
    expect(body).toMatchObject({
      apiKeys: [
        {
          id: apiKey.id,
          name: "CLI",
          start: apiKey.start,
          lastUsedAt: null,
          createdBy: { name: "Olu Owner", email: o.email },
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain(key);
  });

  it("calls workspace routes as its creator and notes when it was used", async () => {
    const o = await owner();
    const { key, apiKey } = await createKey(o.cookie, o.workspaceId);
    const created = await t.app.request(
      `/v1/workspaces/${o.workspaceId}/programs`,
      withKey(key, "POST", newProgram()),
    );
    expect(created.status).toBe(201);
    const listed = await t.app.request(
      `/v1/workspaces/${o.workspaceId}/programs`,
      withKey(key),
    );
    expect(listed.status).toBe(200);
    const [row] = await t.deps.db
      .select({ lastUsedAt: apiKeys.lastUsedAt })
      .from(apiKeys)
      .where(eq(apiKeys.id, apiKey.id));
    expect(row?.lastUsedAt).toBeInstanceOf(Date);
  });

  it("works only in its own workspace, and only on workspace routes", async () => {
    const o = await owner();
    const other = await createWorkspace(
      t.app,
      o.cookie,
      `ws-${crypto.randomUUID()}`,
    );
    const { key } = await createKey(o.cookie, o.workspaceId);
    const elsewhere = await t.app.request(
      `/v1/workspaces/${other}/programs`,
      withKey(key),
    );
    expect(elsewhere.status).toBe(404);
    const me = await t.app.request("/v1/me/memberships", withKey(key));
    expect(me.status).toBe(401);
  });

  it("refuses wrong, malformed and revoked keys without trying cookies", async () => {
    const o = await owner();
    const { key, apiKey } = await createKey(o.cookie, o.workspaceId);
    const programs = `/v1/workspaces/${o.workspaceId}/programs`;
    for (const authorization of [
      "Bearer dop_api_not-a-real-key",
      "Bearer sk_live_something",
      `Basic ${key}`,
    ]) {
      const res = await t.app.request(programs, {
        headers: { Authorization: authorization, Cookie: o.cookie },
      });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_api_key" });
    }

    const revoked = await t.app.request(
      `${keys(o.workspaceId)}/${apiKey.id}`,
      asUser(o.cookie, "DELETE"),
    );
    expect(revoked.status).toBe(204);
    expect((await t.app.request(programs, withKey(key))).status).toBe(401);
  });

  it("can't list, make or revoke keys", async () => {
    const o = await owner();
    const { key, apiKey } = await createKey(o.cookie, o.workspaceId);
    const base = keys(o.workspaceId);
    const attempts = [
      t.app.request(base, withKey(key)),
      t.app.request(base, withKey(key, "POST", { name: "More" })),
      t.app.request(`${base}/${apiKey.id}`, withKey(key, "DELETE")),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        error: "api_key_not_allowed",
        problems: [BROWSER_ONLY_PROBLEM],
      });
    }
  });

  it("acts with its creator's current role, and stops when they leave", async () => {
    const o = await owner();
    const adminCookie = await addMember(t, {
      workspaceId: o.workspaceId,
      email: `admin-${crypto.randomUUID()}@x.test`,
      role: "admin",
    });
    const { key } = await createKey(adminCookie, o.workspaceId);
    const programs = `/v1/workspaces/${o.workspaceId}/programs`;
    expect((await t.app.request(programs, withKey(key))).status).toBe(200);

    const left = await t.app.request(
      "/api/auth/organization/leave",
      asUser(adminCookie, "POST", { organizationId: o.workspaceId }),
    );
    expect(left.status).toBe(200);
    expect((await t.app.request(programs, withKey(key))).status).toBe(404);
  });

  it("lets only owners and admins manage keys", async () => {
    const o = await owner();
    const memberCookie = await addMember(t, {
      workspaceId: o.workspaceId,
      email: `member-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    const res = await t.app.request(
      keys(o.workspaceId),
      asUser(memberCookie, "POST", { name: "Mine" }),
    );
    expect(res.status).toBe(403);
  });

  it("caps how many keys a workspace has", async () => {
    const o = await owner();
    await Promise.all(
      Array.from({ length: MAX_KEYS_PER_WORKSPACE }, (_, i) =>
        createKey(o.cookie, o.workspaceId, `Key ${i}`),
      ),
    );
    const res = await t.app.request(
      keys(o.workspaceId),
      asUser(o.cookie, "POST", { name: "One more" }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "too_many_api_keys" });
  });
});
