import {
  affiliates,
  ledgerBalances,
  ledgerEntries,
  migrationImportRows,
  migrationImports,
  referrals,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { processImport } from "@dop/migrations/background";
import { and, eq } from "drizzle-orm";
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
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

it("previews and imports a full 993-record export with customers and exact balances once", async () => {
  const ctx = await backgroundContext(t);
  const promoters = await uploadFile(t, ctx, {
    kind: "promoters",
    content: promoterCsv(993),
  });
  const customers = await uploadFile(t, ctx, {
    kind: "customers",
    content:
      "id,promoter_id,stripe_customer_id,referred_at,first_paid_at,commissioned_payments\nr1,p0,cus_importlarge,2025-01-01T00:00:00Z,2025-02-01T00:00:00Z,3",
  });
  const balances = await uploadFile(t, ctx, {
    kind: "balances",
    content:
      "id,promoter_id,amount_minor,currency\nb1,p0,9007199254740993,USD\nb2,p0,12000,EUR",
  });
  expect(promoters.records).toBe(993);
  const queued = await startImport(t, ctx, {
    promoters: promoters.id,
    customers: customers.id,
    balances: balances.id,
  });
  expect(queued.status).toBe("queued");
  const preview = await runPhase(t, ctx, queued.id);
  expect(preview).toMatchObject({
    status: "ready",
    totalRecords: 996,
    processedRecords: 996,
    committedRecords: 0,
    summary: {
      promoters: 993,
      customers: 1,
      balances: 2,
      skipped: 0,
      totals: [
        { currency: "USD", amount: "9007199254740993" },
        { currency: "EUR", amount: "12000" },
      ],
    },
  });
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
  expect(await t.deps.db.select().from(referrals)).toEqual([]);
  expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
  expect(await t.deps.db.select().from(user)).toHaveLength(1);
  await approve(t, ctx, preview);
  const result = await runPhase(t, ctx, queued.id);
  expect(result).toMatchObject({
    status: "completed",
    committedRecords: 996,
    result: preview.summary,
  });
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(993);
  expect(
    (await t.deps.db.select().from(ledgerEntries)).map((row) => row.amount),
  ).toEqual([9007199254740993n, 12000n]);
  await approve(t, ctx, preview);
  expect((await readImport(t, ctx, queued.id)).committedRecords).toBe(996);
  const repeated = await startImport(t, ctx, {
    promoters: promoters.id,
    customers: customers.id,
    balances: balances.id,
  });
  expect((await runPhase(t, ctx, repeated.id)).summary).toMatchObject({
    promoters: 0,
    customers: 0,
    balances: 0,
    skipped: 996,
    totals: [],
  });
}, 90_000);

it("requires a complete preview and its exact fingerprint before enqueueing money writes", async () => {
  const ctx = await backgroundContext(t);
  const upload = await uploadFile(t, ctx, {
    kind: "promoters",
    content: promoterCsv(2),
  });
  const item = await startImport(t, ctx, { promoters: upload.id });
  expect(
    (
      await t.app.request(
        `${ctx.base}/imports/${item.id}/approve`,
        asUser(ctx.cookie, "POST", { fingerprint: item.fingerprint }),
      )
    ).status,
  ).toBe(409);
  const preview = await runPhase(t, ctx, item.id);
  expect(
    (
      await t.app.request(
        `${ctx.base}/imports/${item.id}/approve`,
        asUser(ctx.cookie, "POST", { fingerprint: "wrong" }),
      )
    ).status,
  ).toBe(409);
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
  expect((await readImport(t, ctx, preview.id)).phase).toBe("preview");
});
it("detects late duplicate source IDs across batches before any domain writes", async () => {
  const ctx = await backgroundContext(t);
  const content = `${promoterCsv(51)}\np0,partner-0@example.test,Partner 0,approved,partner-0`;
  const upload = await uploadFile(t, ctx, { kind: "promoters", content });
  const item = await startImport(t, ctx, { promoters: upload.id });
  await expect(runPhase(t, ctx, item.id)).rejects.toThrow(
    "Duplicate promoters source ID p0",
  );
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
  expect((await readImport(t, ctx, item.id)).processedRecords).toBe(50);
});
it("detects conflicting codes across batches before any domain writes", async () => {
  const ctx = await backgroundContext(t);
  const upload = await uploadFile(t, ctx, {
    kind: "promoters",
    content: `${promoterCsv(50)}\np51,other@example.test,Other,approved,partner-0`,
  });
  const item = await startImport(t, ctx, { promoters: upload.id });
  await expect(runPhase(t, ctx, item.id)).rejects.toThrow(
    "conflicting promoter identities",
  );
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
});
it("ignores duplicate cursor deliveries and atomically checkpoints each commit batch", async () => {
  const ctx = await backgroundContext(t);
  const upload = await uploadFile(t, ctx, {
    kind: "promoters",
    content: promoterCsv(51),
  });
  const item = await startImport(t, ctx, { promoters: upload.id });
  const preview = await runPhase(t, ctx, item.id);
  await approve(t, ctx, preview);
  const signal = new AbortController().signal;
  await processImport(
    t.deps,
    { importId: item.id, phase: "commit", cursor: 0 },
    signal,
  );
  await processImport(
    t.deps,
    { importId: item.id, phase: "commit", cursor: 0 },
    signal,
  );
  expect((await readImport(t, ctx, item.id)).committedRecords).toBe(50);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(50);
  await t.deps.db
    .delete(migrationImportRows)
    .where(
      and(
        eq(migrationImportRows.importId, item.id),
        eq(migrationImportRows.position, 50),
      ),
    );
  await expect(
    processImport(
      t.deps,
      { importId: item.id, phase: "commit", cursor: 50 },
      signal,
    ),
  ).rejects.toThrow("Prepared import records are missing");
  const [saved] = await t.deps.db
    .select()
    .from(migrationImports)
    .where(eq(migrationImports.id, item.id));
  expect(saved?.committedRecords).toBe(50);
  expect(saved?.result?.promoters).toBe(50);
});

async function previewHeldBalance() {
  const ctx = await backgroundContext(t);
  const promoters = await uploadFile(t, ctx, {
    kind: "promoters",
    content: promoterCsv(1),
  });
  const balances = await uploadFile(t, ctx, {
    kind: "balances",
    format: "json",
    content: JSON.stringify([
      {
        id: "held",
        promoter_id: "p0",
        amount_minor: "12345",
        currency: "EUR",
        held: true,
      },
      {
        id: "due",
        promoter_id: "p0",
        amount_minor: "345",
        currency: "USD",
        held: false,
      },
    ]),
  });
  const uploads = { promoters: promoters.id, balances: balances.id };
  const item = await startImport(t, ctx, uploads);
  const preview = await runPhase(t, ctx, item.id);
  return { ctx, uploads, item, preview };
}

it("keeps a JSON hold through preview, approval and repeated import", async () => {
  const { ctx, uploads, item, preview } = await previewHeldBalance();
  const { db } = t.deps;
  const [staged] = await db
    .select()
    .from(migrationImportRows)
    .where(eq(migrationImportRows.externalId, "held"));
  expect.soft(staged?.data).toMatchObject({ held: true });
  expect(await db.select().from(ledgerEntries)).toEqual([]);
  const duplicate = await uploadFile(t, ctx, {
    kind: "balances",
    format: "json",
    content: JSON.stringify([
      {
        id: "new-id",
        promoter_id: "p0",
        amount_minor: "12345",
        currency: "EUR",
      },
    ]),
  });
  const race = await startImport(t, ctx, {
    promoters: uploads.promoters,
    balances: duplicate.id,
  });
  const otherPreview = await runPhase(t, ctx, race.id);
  await approve(t, ctx, preview);
  expect((await runPhase(t, ctx, item.id)).status).toBe("completed");
  await approve(t, ctx, otherPreview);
  await expect(runPhase(t, ctx, race.id)).rejects.toThrow(
    "already has an imported EUR",
  );
  const repeat = await startImport(t, ctx, uploads);
  expect((await runPhase(t, ctx, repeat.id)).summary.skipped).toBe(3);
  const conflict = await startImport(t, ctx, { balances: duplicate.id });
  await expect(runPhase(t, ctx, conflict.id)).rejects.toThrow(
    "already has an imported EUR",
  );
  const scope = { workspaceId: ctx.workspaceId, now: new Date() };
  expect(await ledgerBalances(db, { ...scope, livemode: true })).toEqual([]);
  expect(await ledgerBalances(db, { ...scope, livemode: false })).toMatchObject(
    [
      { currency: "EUR", held: 12345n, due: 0n },
      { currency: "USD", held: 0n, due: 345n },
    ],
  );
});

it("refuses a legacy preview that discarded a JSON hold", async () => {
  const { ctx, item, preview } = await previewHeldBalance();
  await t.deps.db
    .update(migrationImportRows)
    .set({
      data: { id: "held", promoterId: "p0", amount: "12345", currency: "EUR" },
    })
    .where(
      and(
        eq(migrationImportRows.importId, item.id),
        eq(migrationImportRows.externalId, "held"),
      ),
    );
  await approve(t, ctx, preview);
  await expect(runPhase(t, ctx, item.id)).rejects.toThrow(
    "Prepare a new preview",
  );
  expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
});
