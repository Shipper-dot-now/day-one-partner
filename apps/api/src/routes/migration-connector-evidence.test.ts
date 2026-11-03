import {
  importedCustomers,
  ledgerEntries,
  migrationConnectorRecords,
  type SourceProgram,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import {
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

it("reports incomplete money evidence without presenting it as a verified zero balance", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource({ customer: true }));
  await t.deps.db.insert(migrationConnectorRecords).values({
    workspaceId: ctx.workspaceId,
    connectorId: ctx.id,
    kind: "commission",
    externalId: "unknown-currency",
    programKey: "campaign1",
    data: {
      kind: "commission",
      id: "unknown-currency",
      programId: "campaign1",
      promoterId: "promoter1",
      customerId: null,
      paymentId: null,
      paidAt: null,
      amount: "99999",
      currency: null,
      status: "unknown",
      issues: ["Verify commission currency and payout status."],
    },
  });
  const result = await status(t, ctx);
  expect(result.counts).toMatchObject({
    customers: 1,
    importedCustomers: 0,
    activeCustomers: 0,
    queuedCustomers: 0,
    pendingReviewCustomers: 0,
    unverifiedCommissions: 1,
  });
  expect(result.totals).toEqual([
    { currency: "USD", amount: "12345", held: "0" },
  ]);
});

it("preserves unsupported schedules for review while allowing the import to start", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  const response = await t.app.request(
    `/v1/workspaces/${ctx.workspaceId}/programs`,
    asUser(ctx.cookie, "POST", newProgram()),
  );
  expect(response.status).toBe(201);
  const destination = z.object({ id: z.uuid() }).parse(await response.json());
  const [source] = await t.deps.db
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, ctx.id),
        eq(migrationConnectorRecords.kind, "program"),
      ),
    );
  if (source?.data.kind !== "program")
    throw new Error("Missing source program");
  const data: SourceProgram = {
    ...source.data,
    blockingReasons: [
      "50% first month followed by 30% recurring is unsupported.",
    ],
  };
  await t.deps.db
    .update(migrationConnectorRecords)
    .set({ data })
    .where(eq(migrationConnectorRecords.id, source.id));
  const mapping = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/programs`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      destinationProgramId: destination.id,
      confirmMatchingTerms: true,
    }),
  );
  expect(mapping.status).toBe(409);
  await t.deps.db
    .update(migrationConnectorRecords)
    .set({ destinationId: destination.id, issues: [] })
    .where(eq(migrationConnectorRecords.id, source.id));
  const preview = await status(t, ctx);
  expect(preview.programs[0]?.blockingReasons).toEqual(data.blockingReasons);
  const switching = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: preview.fingerprint,
      confirmSourceStopped: true,
    }),
  );
  expect(switching.status).toBe(202);
  expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
});

it("separates imported customers awaiting evidence from discovered customers", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(
    t,
    ctx.id,
    rewardfulSource({ customer: true, paid: true }),
  );
  const terms = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/terms`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      attribution: "first_click",
      confirmMatchingTerms: true,
    }),
  );
  expect(terms.status).toBe(200);
  await driveConnector(
    t,
    ctx.id,
    rewardfulSource({ customer: true, paid: true }),
  );
  const switching = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
      confirmSourceStopped: true,
    }),
  );
  expect(switching.status).toBe(202);
  await driveConnector(
    t,
    ctx.id,
    rewardfulSource({ customer: true, paid: true }),
  );
  expect((await status(t, ctx)).counts).toMatchObject({
    customers: 1,
    importedCustomers: 1,
    activeCustomers: 0,
    queuedCustomers: 0,
    pendingReviewCustomers: 1,
  });
  const [customer] = await t.deps.db.select().from(importedCustomers);
  expect(customer?.activationStatus).not.toBe("active");
  await t.deps.db
    .update(migrationConnectorRecords)
    .set({ destinationId: null })
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, ctx.id),
        eq(migrationConnectorRecords.kind, "customer"),
      ),
    );
  expect((await status(t, ctx)).counts.importedCustomers).toBe(1);
});
