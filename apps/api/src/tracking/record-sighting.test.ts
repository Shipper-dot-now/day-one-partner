import { scriptSightings } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { recordSighting } from "./record-sighting.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const NOW = new Date("2026-10-25T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

/** A workspace whose host list someone filled with 50 made-up sites. */
async function floodedWorkspace(lastSeenAt: Date) {
  const owner = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    owner,
    `ws-${crypto.randomUUID()}`,
  );
  await t.deps.db.insert(scriptSightings).values(
    Array.from({ length: 50 }, (_, i) => ({
      workspaceId,
      host: `fake-${i}.example`,
      firstSeenAt: lastSeenAt,
      lastSeenAt,
    })),
  );
  return workspaceId;
}

const hosts = async (workspaceId: string) =>
  (
    await t.deps.db
      .select({ host: scriptSightings.host })
      .from(scriptSightings)
      .where(eq(scriptSightings.workspaceId, workspaceId))
  ).map((row) => row.host);

it("lets the real site in once made-up hosts have gone stale", async () => {
  const workspaceId = await floodedWorkspace(daysAgo(8));
  await recordSighting(t.deps.db, {
    workspaceKey: workspaceId,
    host: "acme.com",
    now: NOW,
  });
  const listed = await hosts(workspaceId);
  expect(listed).toContain("acme.com");
  expect(listed).toHaveLength(50);
});

it("keeps the cap while every listed host is still being seen", async () => {
  const workspaceId = await floodedWorkspace(daysAgo(1));
  await recordSighting(t.deps.db, {
    workspaceKey: workspaceId,
    host: "acme.com",
    now: NOW,
  });
  expect(await hosts(workspaceId)).not.toContain("acme.com");
});
