import { migrationConnectorRecords, migrationConnectors } from "@dop/db";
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

async function prepare(ctx: Awaited<ReturnType<typeof connectorContext>>) {
  await t.deps.db
    .update(migrationConnectors)
    .set({
      source: "firstpromoter",
      status: "discovering",
      phase: "prepare",
      cursor: null,
      fingerprint: null,
    })
    .where(eq(migrationConnectors.id, ctx.id));
  await driveConnector(t, ctx.id, rewardfulSource());
}

async function rewardEvidence(
  ctx: Awaited<ReturnType<typeof connectorContext>>,
  amount: number,
) {
  await t.deps.db
    .insert(migrationConnectorRecords)
    .values({
      workspaceId: ctx.workspaceId,
      connectorId: ctx.id,
      kind: "configuration",
      externalId: "rewards:12",
      programKey: "unresolved",
      data: {
        kind: "configuration",
        id: "rewards:12",
        programId: "unresolved",
        issues: [],
        original: {
          id: 12,
          schemas: [{ unit: "cash", amount, flat_amount: false, rules: [] }],
        },
      },
    })
    .onConflictDoUpdate({
      target: [
        migrationConnectorRecords.connectorId,
        migrationConnectorRecords.kind,
        migrationConnectorRecords.externalId,
        migrationConnectorRecords.programKey,
      ],
      set: {
        data: {
          kind: "configuration",
          id: "rewards:12",
          programId: "unresolved",
          issues: [],
          original: {
            id: 12,
            schemas: [{ unit: "cash", amount, flat_amount: false, rules: [] }],
          },
        },
      },
    });
}

it("invalidates a confirmed mapping when its associated source reward changes", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  const [program] = await t.deps.db
    .select()
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, ctx.id),
        eq(migrationConnectorRecords.kind, "program"),
      ),
    );
  if (program?.data.kind !== "program") throw new Error("Missing program");
  await t.deps.db
    .update(migrationConnectorRecords)
    .set({
      data: {
        ...program.data,
        original: {
          id: "campaign1",
          landing_url: "https://merchant.example",
          visitor_cookie_life: 60,
          rewards_for_promoters: [{ reward_id: 12, apply_on: "all" }],
        },
      },
    })
    .where(eq(migrationConnectorRecords.id, program.id));
  await rewardEvidence(ctx, 30);
  await prepare(ctx);
  const created = await t.app.request(
    `/v1/workspaces/${ctx.workspaceId}/programs`,
    asUser(ctx.cookie, "POST", newProgram()),
  );
  expect(created.status).toBe(201);
  const destination = z.object({ id: z.uuid() }).parse(await created.json());
  const mapping = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/programs`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      destinationProgramId: destination.id,
      confirmMatchingTerms: true,
    }),
  );
  expect(mapping.status).toBe(200);
  await driveConnector(t, ctx.id, rewardfulSource());
  expect((await status(t, ctx)).programs[0]?.destinationProgramId).toBe(
    destination.id,
  );
  await prepare(ctx);
  expect((await status(t, ctx)).programs[0]?.destinationProgramId).toBe(
    destination.id,
  );
  await rewardEvidence(ctx, 40);
  await prepare(ctx);
  expect((await status(t, ctx)).programs[0]?.destinationProgramId).toBeNull();
});

it("keeps the approval and mapping when only live campaign stats change", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  const withStats = async (salesCount: number) => {
    const [program] = await t.deps.db
      .select()
      .from(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, ctx.id),
          eq(migrationConnectorRecords.kind, "program"),
        ),
      );
    if (program?.data.kind !== "program") throw new Error("Missing program");
    await t.deps.db
      .update(migrationConnectorRecords)
      .set({
        data: {
          ...program.data,
          original: {
            id: "campaign1",
            landing_url: "https://merchant.example",
            visitor_cookie_life: 60,
            rewards_for_promoters: [{ reward_id: 12, apply_on: "all" }],
            stats: { sales_count: salesCount, referrals_count: salesCount },
          },
        },
      })
      .where(eq(migrationConnectorRecords.id, program.id));
  };
  await withStats(10);
  await rewardEvidence(ctx, 30);
  await prepare(ctx);
  const before = await status(t, ctx);
  await withStats(11);
  await prepare(ctx);
  expect((await status(t, ctx)).fingerprint).toBe(before.fingerprint);
  await rewardEvidence(ctx, 40);
  await prepare(ctx);
  expect((await status(t, ctx)).fingerprint).not.toBe(before.fingerprint);
});
