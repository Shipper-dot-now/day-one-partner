import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

type Post = { id: string; title: string; body: string };

async function company(approval: "auto" | "manual" = "auto") {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const program = (await (
    await t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram({ approval })),
    )
  ).json()) as { id: string; slug: string };
  const posts = `/v1/workspaces/${workspaceId}/programs/${program.id}/posts`;
  return { cookie, workspaceId, program, posts };
}

const POST = {
  title: "Launch tweet",
  body: "Acme saves me hours every week. Try it: {link}",
};

async function write(cookie: string, path: string, body: unknown = POST) {
  const res = await t.app.request(path, asUser(cookie, "POST", body));
  return { res, post: (await res.json()) as Post };
}

describe("a company's posts", () => {
  it("are written, listed, rewritten and removed", async () => {
    const c = await company();
    const { res, post } = await write(c.cookie, c.posts);
    expect(res.status).toBe(201);
    expect(post).toMatchObject(POST);

    const updated = await t.app.request(
      `${c.posts}/${post.id}`,
      asUser(c.cookie, "PUT", { title: "Newsletter", body: "Read: {link}" }),
    );
    expect(updated.status).toBe(200);

    const list = await t.app.request(c.posts, asUser(c.cookie, "GET"));
    expect(await list.json()).toEqual({
      posts: [{ id: post.id, title: "Newsletter", body: "Read: {link}" }],
    });

    const removed = await t.app.request(
      `${c.posts}/${post.id}`,
      asUser(c.cookie, "DELETE"),
    );
    expect(removed.status).toBe(204);
    const empty = await t.app.request(c.posts, asUser(c.cookie, "GET"));
    expect(await empty.json()).toEqual({ posts: [] });
  });

  it.each([
    ["an empty title", { ...POST, title: "  " }],
    ["a body over 2000 characters", { ...POST, body: "x".repeat(2001) }],
  ])("refuses %s", async (_, body) => {
    const c = await company();
    const { res } = await write(c.cookie, c.posts, body);
    expect(res.status).toBe(400);
  });

  it("can't be read or written through another workspace's program", async () => {
    const mine = await company();
    const theirs = await company();
    const foreign = `/v1/workspaces/${mine.workspaceId}/programs/${theirs.program.id}/posts`;
    expect((await write(mine.cookie, foreign)).res.status).toBe(404);
    const listed = await t.app.request(foreign, asUser(mine.cookie, "GET"));
    expect(listed.status).toBe(404);

    const { post } = await write(theirs.cookie, theirs.posts);
    const removed = await t.app.request(
      `${foreign}/${post.id}`,
      asUser(mine.cookie, "DELETE"),
    );
    expect(removed.status).toBe(404);
  });
});

describe("posts in the promoter's portal", () => {
  async function promoterOf(c: Awaited<ReturnType<typeof company>>) {
    const cookie = await signUp(t.app, `ada-${crypto.randomUUID()}@x.test`);
    await t.app.request(
      `/v1/programs/${c.program.slug}/applications`,
      asUser(cookie, "POST", {}),
    );
    const res = await t.app.request(
      "/v1/me/memberships",
      asUser(cookie, "GET"),
    );
    const { memberships } = (await res.json()) as {
      memberships: { posts: Post[] }[];
    };
    return memberships[0]?.posts;
  }

  it("shows approved promoters the company's posts", async () => {
    const c = await company("auto");
    await write(c.cookie, c.posts);
    expect(await promoterOf(c)).toMatchObject([POST]);
  });

  it("shows nothing while the application is pending", async () => {
    const c = await company("manual");
    await write(c.cookie, c.posts);
    expect(await promoterOf(c)).toEqual([]);
  });
});
