import { affiliates, programs, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { jobs } from "@dop/queue";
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

/** An approved affiliate in the workspace's program, made directly. */
async function approvedAffiliate(workspaceId: string) {
  const [program] = await t.deps.db
    .select({ id: programs.id })
    .from(programs)
    .where(eq(programs.workspaceId, workspaceId));
  const id = crypto.randomUUID();
  await t.deps.db
    .insert(user)
    .values({ id, email: "pat@p.test", name: "Pat", emailVerified: true });
  await t.deps.db.insert(affiliates).values({
    workspaceId,
    programId: program?.id ?? "",
    userId: id,
    status: "approved",
  });
  return program?.id ?? "";
}

const announcementEmails = async () =>
  (await t.deps.boss.findJobs<Email>(jobs.email.name))
    .map((job) => job.data)
    .filter((email) => email.template.kind === "announcement");

describe("MCP announcement tools", () => {
  it("counts the audience, sends a test, then the real thing, and lists it", async () => {
    const { workspaceId, key } = await workspaceWithKey(t);
    const programId = await approvedAffiliate(workspaceId);
    const client = await connectAgent(t, { key, clients });

    expect(await callJson(client, "count_announcement_audience")).toEqual({
      recipients: 1,
    });
    expect(
      await callJson(client, "count_announcement_audience", { programId }),
    ).toEqual({ recipients: 1 });

    const message = { subject: "New banners", body: "Grab them.\n\nThanks" };
    expect(
      await callJson(client, "send_announcement", { ...message, test: true }),
    ).toEqual({ announcement: null, recipients: 1 });
    expect((await announcementEmails()).map((email) => email.to)).not.toContain(
      "pat@p.test",
    );

    const sent = await callJson(client, "send_announcement", message);
    expect(sent).toMatchObject({
      recipients: 1,
      announcement: { subject: "New banners", recipients: 1 },
    });
    const listed = await callJson(client, "list_announcements");
    expect(JSON.stringify(listed)).toContain("New banners");
  });

  it("passes on the API's refusal when nobody would get it", async () => {
    const { key } = await workspaceWithKey(t);
    const client = await connectAgent(t, { key, clients });
    const result = await client.callTool({
      name: "send_announcement",
      arguments: { subject: "Hi", body: "There" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("409");
    expect(textOf(result)).toContain("No approved affiliates");
  });

  it("lets a member's key read but not send", async () => {
    const { workspaceId, key } = await workspaceWithKey(t, "member");
    await approvedAffiliate(workspaceId);
    const client = await connectAgent(t, { key, clients });
    expect(await callJson(client, "list_announcements")).toEqual({
      announcements: [],
    });
    const result = await client.callTool({
      name: "send_announcement",
      arguments: { subject: "Hi", body: "There" },
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("403");
  });
});
