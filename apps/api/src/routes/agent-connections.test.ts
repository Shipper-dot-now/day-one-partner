import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { connectWithOAuth, refresh } from "../test/agent-oauth.ts";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const Connections = z.object({
  agentConnections: z.array(
    z.object({
      id: z.string(),
      name: z.string().nullable(),
      redirectHost: z.string().nullable(),
      connectedAt: z.string(),
      lastActiveAt: z.string(),
      user: z.object({ email: z.string() }),
    }),
  ),
});

const pathOf = (workspaceId: string) =>
  `/v1/workspaces/${workspaceId}/agent-connections`;

async function list(cookie: string, workspaceId: string) {
  const res = await t.app.request(pathOf(workspaceId), asUser(cookie, "GET"));
  expect(res.status).toBe(200);
  return Connections.parse(await res.json()).agentConnections;
}

const disconnect = (cookie: string, workspaceId: string, id: string) =>
  t.app.request(`${pathOf(workspaceId)}/${id}`, asUser(cookie, "DELETE"));

const programs = (workspaceId: string, token: string) =>
  t.app.request(`/v1/workspaces/${workspaceId}/programs`, {
    headers: { Authorization: `Bearer ${token}` },
  });

async function workspaceWithMember() {
  const ownerEmail = `owner-${crypto.randomUUID()}@x.test`;
  const owner = await signUp(t.app, ownerEmail);
  const workspaceId = await createWorkspace(
    t.app,
    owner,
    `ws-${crypto.randomUUID()}`,
  );
  const memberEmail = `member-${crypto.randomUUID()}@x.test`;
  const member = await addMember(t, {
    workspaceId,
    email: memberEmail,
    role: "member",
  });
  return { owner, ownerEmail, member, memberEmail, workspaceId };
}

describe("agents connected with OAuth", () => {
  it("lists everyone's for owners and only their own for members", async () => {
    const w = await workspaceWithMember();
    const { client } = await connectWithOAuth(t, {
      cookie: w.owner,
      workspaceId: w.workspaceId,
      name: "Claude",
    });
    await client.close();
    const mine = await connectWithOAuth(t, {
      cookie: w.member,
      workspaceId: w.workspaceId,
      name: "ChatGPT",
    });
    await mine.client.close();

    const all = await list(w.owner, w.workspaceId);
    expect(all.map((c) => [c.name, c.user.email]).sort()).toEqual(
      [
        ["ChatGPT", w.memberEmail],
        ["Claude", w.ownerEmail],
      ].sort(),
    );
    expect(all[0]?.redirectHost).toBe("localhost:6274");

    const own = await list(w.member, w.workspaceId);
    expect(own.map((c) => c.name)).toEqual(["ChatGPT"]);
  });

  it("cuts an agent off at once: its access token and refresh token stop working", async () => {
    const w = await workspaceWithMember();
    const { client, provider } = await connectWithOAuth(t, {
      cookie: w.owner,
      workspaceId: w.workspaceId,
    });
    await client.close();
    const token = provider.saved?.access_token ?? "";
    expect((await programs(w.workspaceId, token)).status).toBe(200);

    const [connection] = await list(w.owner, w.workspaceId);
    const res = await disconnect(w.owner, w.workspaceId, connection?.id ?? "");
    expect(res.status).toBe(204);

    expect((await programs(w.workspaceId, token)).status).toBe(401);
    expect((await refresh(t, provider)).status).toBe(400);
    expect(await list(w.owner, w.workspaceId)).toEqual([]);
  });

  it("never revives an old token when the same agent connects again", async () => {
    const w = await workspaceWithMember();
    const first = await connectWithOAuth(t, {
      cookie: w.owner,
      workspaceId: w.workspaceId,
    });
    await first.client.close();
    const oldToken = first.provider.saved?.access_token ?? "";
    const [connection] = await list(w.owner, w.workspaceId);
    await disconnect(w.owner, w.workspaceId, connection?.id ?? "");

    // Tokens carry whole seconds; reconnect in a later one.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const again = await connectWithOAuth(t, {
      cookie: w.owner,
      workspaceId: w.workspaceId,
      provider: first.provider,
    });
    await again.client.close();
    const newToken = again.provider.saved?.access_token ?? "";

    expect((await programs(w.workspaceId, newToken)).status).toBe(200);
    expect((await programs(w.workspaceId, oldToken)).status).toBe(401);
  });

  it("lets a member disconnect their own agent but not someone else's", async () => {
    const w = await workspaceWithMember();
    for (const cookie of [w.owner, w.member]) {
      const { client } = await connectWithOAuth(t, {
        cookie,
        workspaceId: w.workspaceId,
      });
      await client.close();
    }
    const all = await list(w.owner, w.workspaceId);
    const owners = all.find((c) => c.user.email === w.ownerEmail);
    const members = all.find((c) => c.user.email === w.memberEmail);

    const refused = await disconnect(w.member, w.workspaceId, owners?.id ?? "");
    expect(refused.status).toBe(404);
    const own = await disconnect(w.member, w.workspaceId, members?.id ?? "");
    expect(own.status).toBe(204);
    expect((await list(w.owner, w.workspaceId)).map((c) => c.id)).toEqual([
      owners?.id,
    ]);
  });

  it("can't be seen or used by an agent itself", async () => {
    const w = await workspaceWithMember();
    const { client, provider } = await connectWithOAuth(t, {
      cookie: w.owner,
      workspaceId: w.workspaceId,
    });
    await client.close();
    const res = await t.app.request(pathOf(w.workspaceId), {
      headers: { Authorization: `Bearer ${provider.saved?.access_token}` },
    });
    expect(res.status).toBe(403);
  });
});
