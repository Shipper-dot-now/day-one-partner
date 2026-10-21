import { affiliates, member, migrationImports } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { processImport } from "@dop/migrations/background";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  approve,
  backgroundContext,
  promoterCsv,
  readImport,
  runPhase,
  startImport,
  uploadFile,
} from "../test/background-migrations.ts";
import { addMember, createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

it("rolls back data and cursor together when queuing the continuation fails, then handles concurrent retries once", async () => {
  const ctx = await backgroundContext(t);
  const file = await uploadFile(t, ctx, {
    kind: "promoters",
    content: promoterCsv(51),
  });
  const item = await startImport(t, ctx, { promoters: file.id });
  await approve(t, ctx, await runPhase(t, ctx, item.id));
  const batch = { importId: item.id, phase: "commit" as const, cursor: 0 };
  const send = vi
    .spyOn(t.deps.boss, "send")
    .mockRejectedValueOnce(new Error("Queue storage unavailable"));
  try {
    await expect(
      processImport(t.deps, batch, new AbortController().signal),
    ).rejects.toThrow("Queue storage unavailable");
  } finally {
    send.mockRestore();
  }
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
  expect((await readImport(t, ctx, item.id)).committedRecords).toBe(0);
  await Promise.all([
    processImport(t.deps, batch, new AbortController().signal),
    processImport(t.deps, batch, new AbortController().signal),
  ]);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(50);
  expect((await readImport(t, ctx, item.id)).committedRecords).toBe(50);
  const complete = await runPhase(t, ctx, item.id);
  expect(complete.result).toMatchObject({ promoters: 51, skipped: 0 });
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(51);
});

it("pauses after authority is revoked and lets another admin resume saved progress", async () => {
  const ctx = await backgroundContext(t);
  const file = await uploadFile(t, ctx, {
    kind: "promoters",
    content: promoterCsv(51),
  });
  const item = await startImport(t, ctx, { promoters: file.id });
  await approve(t, ctx, await runPhase(t, ctx, item.id));
  await processImport(
    t.deps,
    { importId: item.id, phase: "commit", cursor: 0 },
    new AbortController().signal,
  );
  const admin = await addMember(t, {
    workspaceId: ctx.workspaceId,
    email: "admin@resume.test",
    role: "admin",
  });
  await t.deps.db
    .update(member)
    .set({ role: "member" })
    .where(
      and(eq(member.organizationId, ctx.workspaceId), eq(member.role, "owner")),
    );
  await expect(
    processImport(
      t.deps,
      { importId: item.id, phase: "commit", cursor: 50 },
      new AbortController().signal,
    ),
  ).rejects.toThrow("owner or admin");
  await t.deps.db
    .update(migrationImports)
    .set({ status: "failed" })
    .where(eq(migrationImports.id, item.id));
  expect(
    (
      await t.app.request(
        `${ctx.base}/imports/${item.id}/retry`,
        asUser(ctx.cookie, "POST"),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await t.app.request(
        `${ctx.base}/imports/${item.id}/retry`,
        asUser(admin, "POST"),
      )
    ).status,
  ).toBe(202);
  const complete = await runPhase(t, { ...ctx, cookie: admin }, item.id);
  expect(complete).toMatchObject({
    status: "completed",
    committedRecords: 51,
    result: { promoters: 51, skipped: 0 },
  });
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(51);
});
