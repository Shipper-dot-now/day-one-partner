import { announcementSubscriptions } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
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
  AnnouncementSentJson,
  SubscriptionJson,
} from "../announcements/json.ts";
import { announcementHelpers, tokenOf } from "../test/announcements.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { parsed } from "../test/programs.ts";

// Every announcement links to a page where its person stops that
// company's announcements, and can start them again.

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

describe("the stop link", () => {
  it("stops a company's announcements to that person, and can start them again", async () => {
    const c = await company();
    const programId = await c.program();
    const stopper = await affiliate(c, programId, { email: "stop@p.test" });
    await affiliate(c, programId, { email: "stay@p.test" });
    await send(c, {});
    await sendPages();
    const mine = (await emails()).find((email) => email.to === "stop@p.test");
    const token = tokenOf(mine);

    const before = await parsed(
      t.app.request(`/v1/announcements/subscription?token=${token}`),
      SubscriptionJson,
    );
    expect(before.subscribed).toBe(true);
    expect(before.companyName).toMatch(/^ws-/);

    const stop = (subscribed: boolean) =>
      t.app.request("/v1/announcements/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, subscribed }),
      });
    expect(await parsed(stop(false), SubscriptionJson)).toMatchObject({
      subscribed: false,
    });
    const [row] = await t.deps.db
      .select()
      .from(announcementSubscriptions)
      .where(eq(announcementSubscriptions.userId, stopper));
    expect(row?.stoppedAt).toBeInstanceOf(Date);

    expect(await (await audience(c)).json()).toEqual({ recipients: 1 });
    const again = AnnouncementSentJson.parse(await (await send(c, {})).json());
    expect(again.recipients).toBe(1);
    await sendPages();
    const toStopper = (await emails()).filter(
      (email) => email.to === "stop@p.test",
    );
    expect(toStopper).toHaveLength(1);
    // The same link each time, so an old email still works.
    const stay = (await emails()).filter((email) => email.to === "stay@p.test");
    expect(new Set(stay.map(tokenOf)).size).toBe(1);

    expect(await parsed(stop(true), SubscriptionJson)).toMatchObject({
      subscribed: true,
    });
    expect(await (await audience(c)).json()).toEqual({ recipients: 2 });
  });

  it("knows nothing of a made-up or malformed token", async () => {
    const unknown = await t.app.request(
      `/v1/announcements/subscription?token=${"a".repeat(32)}`,
    );
    expect(unknown.status).toBe(404);
    const malformed = await t.app.request(
      "/v1/announcements/subscription?token=nope",
    );
    expect(malformed.status).toBe(400);
  });
});
