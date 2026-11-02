import { migrationConnectors } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  confirmAttribution,
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
  stepConnector,
} from "../test/connector-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

// Drives a whole switch one step at a time, reading status after each.
it("counts a switch's progress step by step, and how long since it moved", {
  timeout: 20_000,
}, async () => {
  const ctx = await connectorContext(t);
  expect((await status(t, ctx)).progress).toEqual({
    idleSeconds: expect.any(Number),
    // Rewardful's first list, from its first page.
    reading: { resource: "campaigns", page: 1, left: 1 },
    step: null,
    overall: null,
  });
  await driveConnector(t, ctx.id, rewardfulSource());
  await confirmAttribution(t, ctx, rewardfulSource());
  expect((await status(t, ctx)).progress).toBeNull();
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  // The re-read counts from the start: nothing re-read yet, out of a total.
  const started = (await status(t, ctx)).progress;
  expect(started?.step).toEqual({ done: 0, total: expect.any(Number) });
  expect(started?.step?.total).toBeGreaterThan(0);
  expect(started?.overall?.total).toBeGreaterThan(started?.step?.total ?? 0);

  const seen = new Map<string, { done: number; total: number }>();
  let done = 0;
  let finishing = false;
  for (let n = 0; n < 100; n++) {
    const item = await stepConnector(t, ctx.id, rewardfulSource());
    const { progress } = await status(t, ctx);
    if (item.status !== "switching") {
      expect(progress).toBeNull();
      break;
    }
    if (!progress?.overall) throw new Error("Expected switch progress");
    expect(progress.overall.done).toBeGreaterThanOrEqual(done);
    expect(progress.overall.done).toBeLessThanOrEqual(progress.overall.total);
    done = progress.overall.done;
    if (progress.step) {
      expect(progress.step.done).toBeLessThanOrEqual(progress.step.total);
      seen.set(item.phase, progress.step);
    }
    if (item.phase === "finish") {
      finishing = true;
      expect(progress.overall).toEqual({ done, total: done });
    }
  }
  // A step that takes a batch at a time shows it done before moving on.
  expect(seen.get("programs")).toEqual({ done: 1, total: 1 });
  expect(seen.get("promoters")).toEqual({ done: 1, total: 1 });
  expect(finishing).toBe(true);
  expect(done).toBeGreaterThan(0);
});

it("reports how long a running import has gone without moving", async () => {
  const ctx = await connectorContext(t);
  await t.deps.db
    .update(migrationConnectors)
    .set({ updatedAt: new Date(Date.now() - 300_000) })
    .where(eq(migrationConnectors.id, ctx.id));
  expect((await status(t, ctx)).progress?.idleSeconds).toBeGreaterThanOrEqual(
    299,
  );
});

it("shows an import while one of its steps holds the lock", async () => {
  const ctx = await connectorContext(t);
  const locked = Promise.withResolvers<void>();
  const done = Promise.withResolvers<void>();
  // A step locks the import while it saves.
  const step = t.deps.db.transaction(async (tx) => {
    await tx
      .select()
      .from(migrationConnectors)
      .where(eq(migrationConnectors.id, ctx.id))
      .for("update");
    locked.resolve();
    await done.promise;
  });
  await locked.promise;
  const answer = await Promise.race([
    t.app.request(
      `${ctx.base}/connectors/${ctx.id}`,
      asUser(ctx.cookie, "GET"),
    ),
    new Promise<"waiting">((resolve) => setTimeout(resolve, 3000, "waiting")),
  ]);
  done.resolve();
  await step;
  expect(answer).not.toBe("waiting");
  expect(answer !== "waiting" && answer.status).toBe(200);
});
