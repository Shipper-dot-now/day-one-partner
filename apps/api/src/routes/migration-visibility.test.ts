import {
  affiliates,
  ledgerEntries,
  migrationImportRows,
  migrationImports,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { ImportList, ImportStatus } from "@dop/migrations/background";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  approve,
  backgroundContext,
  promoterCsv,
  readImport,
  runPhase,
  startImport,
  uploadFile,
} from "../test/background-migrations.ts";
import {
  addMember,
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

it("dismisses and restores a completed import without changing its records, balances or history", async () => {
  const ctx = await backgroundContext(t);
  const promoter = await uploadFile(t, ctx, {
    kind: "promoters",
    content: promoterCsv(1),
  });
  const balance = await uploadFile(t, ctx, {
    kind: "balances",
    content: "id,promoter_id,amount_minor,currency\nb1,p0,9007199254740993,USD",
  });
  const item = await startImport(t, ctx, {
    promoters: promoter.id,
    balances: balance.id,
  });
  const path = `${ctx.base}/imports/${item.id}/dismiss`;
  const set = (hidden: boolean) =>
    t.app.request(path, asUser(ctx.cookie, "POST", { dismissed: hidden }));
  expect((await set(true)).status).toBe(409);
  await approve(t, ctx, await runPhase(t, ctx, item.id));
  await runPhase(t, ctx, item.id);
  const dismissed = await parsed(set(true), ImportStatus);
  expect(dismissed.dismissedAt).not.toBeNull();
  expect((await parsed(set(true), ImportStatus)).dismissedAt).toBe(
    dismissed.dismissedAt,
  );
  expect(
    await parsed(
      t.app.request(`${ctx.base}/imports`, asUser(ctx.cookie, "GET")),
      ImportList,
    ),
  ).toEqual({ imports: [], hasDismissed: true });
  expect(
    (
      await parsed(
        t.app.request(
          `${ctx.base}/imports?includeDismissed=true`,
          asUser(ctx.cookie, "GET"),
        ),
        ImportList,
      )
    ).imports,
  ).toHaveLength(1);
  expect((await readImport(t, ctx, item.id)).status).toBe("completed");
  expect(await t.deps.db.select().from(migrationImportRows)).toHaveLength(2);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(1);
  expect((await t.deps.db.select().from(ledgerEntries))[0]?.amount).toBe(
    9007199254740993n,
  );
  expect((await parsed(set(false), ImportStatus)).dismissedAt).toBeNull();
  expect(
    (
      await parsed(
        t.app.request(`${ctx.base}/imports`, asUser(ctx.cookie, "GET")),
        ImportList,
      )
    ).imports,
  ).toHaveLength(1);
});

it("persists failed-import dismissal, guards other tenants and roles, and restores visibility on retry", async () => {
  const ctx = await backgroundContext(t);
  const upload = await uploadFile(t, ctx, {
    kind: "promoters",
    content: promoterCsv(1),
  });
  const item = await startImport(t, ctx, { promoters: upload.id });
  await t.deps.db
    .update(migrationImports)
    .set({ status: "failed", error: "Worker interrupted" })
    .where(eq(migrationImports.id, item.id));
  const path = `${ctx.base}/imports/${item.id}/dismiss`;
  const member = await addMember(t, {
    workspaceId: ctx.workspaceId,
    email: "member@dismiss.test",
    role: "member",
  });
  expect(
    (await t.app.request(path, asUser(member, "POST", { dismissed: true })))
      .status,
  ).toBe(403);
  const outsider = await signUp(t.app, "outsider@dismiss.test");
  const otherId = await createWorkspace(t.app, outsider, "other-dismiss");
  expect(
    (
      await t.app.request(
        `/v1/workspaces/${otherId}/migrations/imports/${item.id}/dismiss`,
        asUser(outsider, "POST", { dismissed: true }),
      )
    ).status,
  ).toBe(404);
  expect(
    (await t.app.request(path, asUser(ctx.cookie, "POST", { dismissed: true })))
      .status,
  ).toBe(200);
  expect((await readImport(t, ctx, item.id)).dismissedAt).not.toBeNull();
  expect(
    (
      await t.app.request(
        `${ctx.base}/imports/${item.id}/retry`,
        asUser(ctx.cookie, "POST"),
      )
    ).status,
  ).toBe(202);
  expect((await readImport(t, ctx, item.id)).dismissedAt).toBeNull();
});
