import { migrationConnectorRecords } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

it("counts a source affiliate once while preserving multiple campaign memberships", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  const [original] = await t.deps.db
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, ctx.id),
        eq(migrationConnectorRecords.kind, "promoter"),
      ),
    );
  if (original?.data.kind !== "promoter")
    throw new Error("Missing source promoter");
  await t.deps.db.insert(migrationConnectorRecords).values({
    workspaceId: ctx.workspaceId,
    connectorId: ctx.id,
    kind: "promoter",
    externalId: original.externalId,
    programKey: "second-campaign",
    data: { ...original.data, programId: "second-campaign" },
    issues: [],
  });
  const summary = await status(t, ctx);
  expect(summary.counts.promoters).toBe(1);
  const memberships = await t.deps.db
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, ctx.id),
        eq(migrationConnectorRecords.kind, "promoter"),
      ),
    );
  expect(memberships).toHaveLength(2);
  await t.deps.db.insert(migrationConnectorRecords).values({
    workspaceId: ctx.workspaceId,
    connectorId: ctx.id,
    kind: "promoter",
    externalId: "other-affiliate",
    programKey: "second-campaign",
    data: {
      ...original.data,
      id: "other-affiliate",
      programId: "second-campaign",
    },
    issues: [],
  });
  expect((await status(t, ctx)).counts.promoters).toBe(2);
});
