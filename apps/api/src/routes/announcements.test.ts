import { programs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { jobs } from "@dop/queue";
import { z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  AnnouncementJson,
  AnnouncementSentJson,
} from "../announcements/json.ts";
import { announcementHelpers, tokenOf } from "../test/announcements.ts";
import {
  addMember,
  createTestApp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

// A company emails its approved affiliates an announcement, in its own
// name: once per person, a page at a time, within its limits.

vi.setConfig({ testTimeout: 30_000 });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const { company, affiliate, send, audience, ran, sendPages, emails } =
  announcementHelpers(() => t);
beforeEach(() => ran.clear());

const List = z.object({ announcements: z.array(AnnouncementJson) });

describe("announcements", () => {
  it("emails each approved affiliate once, in the company's name, and records it", async () => {
    const c = await company();
    const one = await c.program();
    const two = await c.program();
    await affiliate(c, one, { email: "both@p.test" });
    await affiliate(c, two, { email: "both@p.test" });
    await affiliate(c, two, { email: "two@p.test" });
    await affiliate(c, one, { email: "pending@p.test", status: "pending" });
    await affiliate(c, one, { email: "gone@p.test", status: "suspended" });

    expect(await (await audience(c)).json()).toEqual({ recipients: 2 });

    const response = await send(c, {});
    expect(response.status).toBe(202);
    const sent = AnnouncementSentJson.parse(await response.json());
    expect(sent.recipients).toBe(2);
    expect(sent.announcement).toMatchObject({
      programId: null,
      subject: "Double commissions",
      recipients: 2,
      sentBy: "Olive Owner",
    });

    await sendPages();
    const out = await emails();
    expect(out.map((email) => email.to).sort()).toEqual([
      "both@p.test",
      "two@p.test",
    ]);
    const [first] = out;
    expect(first?.sender?.name).toMatch(/^ws-/);
    expect(first?.template).toMatchObject({
      kind: "announcement",
      name: "Pat",
      subject: "Double commissions",
      body: "All week.\n\nThanks!",
      actionUrl: `${WEB_URL}/portal`,
    });
    expect(tokenOf(first)).toMatch(/^[0-9a-f]{32}$/);

    const list = await parsed(
      t.app.request(`${c.base}/announcements`, asUser(c.cookie, "GET")),
      List,
    );
    expect(list.announcements).toHaveLength(1);
    expect(list.announcements[0]?.id).toBe(sent.announcement?.id);
  });

  it("goes to one program's affiliates when asked", async () => {
    const c = await company();
    const one = await c.program();
    const two = await c.program();
    await affiliate(c, one, { email: "one@p.test" });
    await affiliate(c, two, { email: "two@p.test" });
    const [named] = await t.deps.db
      .select({ name: programs.name })
      .from(programs)
      .where(eq(programs.id, two));

    const sent = AnnouncementSentJson.parse(
      await (await send(c, { programId: two })).json(),
    );
    expect(sent.announcement).toMatchObject({
      programId: two,
      programName: named?.name,
      recipients: 1,
    });
    await sendPages();
    expect((await emails()).map((email) => email.to)).toEqual(["two@p.test"]);
  });

  it("sends many pages without emailing anyone twice", async () => {
    const c = await company();
    const programId = await c.program();
    for (let n = 0; n < 120; n++)
      await affiliate(c, programId, { email: `p${n}@many.test` });
    expect((await send(c, {})).status).toBe(202);
    await sendPages();
    await sendPages();
    const to = (await emails()).map((email) => email.to);
    expect(to).toHaveLength(120);
    expect(new Set(to).size).toBe(120);
  });

  it("sends a test to the sender alone and records nothing", async () => {
    const c = await company();
    await affiliate(c, await c.program(), { email: "a@p.test" });
    const response = await send(c, { test: true });
    expect(response.status).toBe(202);
    expect(AnnouncementSentJson.parse(await response.json())).toEqual({
      announcement: null,
      recipients: 1,
    });
    expect((await emails()).map((email) => email.to)).toEqual([c.email]);
    expect(
      (await t.deps.boss.findJobs(jobs.announcementSend.name)).length,
    ).toBe(0);
    const list = await parsed(
      t.app.request(`${c.base}/announcements`, asUser(c.cookie, "GET")),
      List,
    );
    expect(list.announcements).toEqual([]);
  });

  it("refuses with nobody to send to, another company's program, or past the daily limit", async () => {
    const c = await company();
    expect((await send(c, {})).status).toBe(409);
    const other = await company();
    const theirs = await other.program();
    expect((await send(c, { programId: theirs })).status).toBe(404);
    expect((await audience(c, `?programId=${theirs}`)).status).toBe(404);

    await affiliate(c, await c.program(), { email: "a@p.test" });
    for (let n = 0; n < 3; n++) expect((await send(c, {})).status).toBe(202);
    const limited = await send(c, {});
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
    // Tests have their own limit.
    expect((await send(c, { test: true })).status).toBe(202);
  });

  it("refuses an empty or oversized message", async () => {
    const c = await company();
    await affiliate(c, await c.program(), { email: "a@p.test" });
    expect((await send(c, { subject: "  " })).status).toBe(400);
    expect((await send(c, { body: "x".repeat(10_001) })).status).toBe(400);
    expect((await send(c, { subject: "x".repeat(151) })).status).toBe(400);
  });

  it("lets members read but only owners and admins send", async () => {
    const c = await company();
    await affiliate(c, await c.program(), { email: "a@p.test" });
    const member = await addMember(t, {
      workspaceId: c.workspaceId,
      email: `m-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    const asMember = (method: string, body?: unknown) =>
      t.app.request(`${c.base}/announcements`, asUser(member, method, body));
    expect((await asMember("GET")).status).toBe(200);
    expect(
      (await asMember("POST", { subject: "Hi", body: "There" })).status,
    ).toBe(403);
  });

  it("lets an API key send, as its member", async () => {
    const c = await company();
    await affiliate(c, await c.program(), { email: "a@p.test" });
    const created = await t.app.request(
      `${c.base}/api-keys`,
      asUser(c.cookie, "POST", { name: "Agent" }),
    );
    const { key } = z.object({ key: z.string() }).parse(await created.json());
    const response = await t.app.request(`${c.base}/announcements`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ subject: "From the agent", body: "Hello" }),
    });
    expect(response.status).toBe(202);
  });
});
