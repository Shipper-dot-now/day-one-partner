import { affiliates, ledgerEntries, migrationRecords } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import {
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());
async function confirmTerms(ctx: Awaited<ReturnType<typeof connectorContext>>) {
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/terms`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      attribution: "first_click",
      confirmMatchingTerms: true,
    }),
  );
  expect(response.status).toBe(200);
  await driveConnector(t, ctx.id, rewardfulSource());
}
async function approve(ctx: Awaited<ReturnType<typeof connectorContext>>) {
  const preview = await status(t, ctx);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: preview.fingerprint,
      confirmSourceStopped: true,
    }),
  );
  expect(response.status).toBe(202);
}
it("keeps the source account identity when reconnecting after a campaign was added", async () => {
  const first = await connectorContext(t);
  await driveConnector(t, first.id, rewardfulSource());
  await confirmTerms(first);
  await approve(first);
  await driveConnector(t, first.id, rewardfulSource());
  const account = (await status(t, first)).sourceAccount;
  const id = crypto.randomUUID();
  const response = await t.app.request(
    `${first.base}/connectors`,
    asUser(first.cookie, "POST", {
      id,
      source: "rewardful",
      apiKey: "same-source-key",
    }),
  );
  expect(response.status).toBe(202);
  const next = { ...first, id };
  const base = rewardfulSource();
  const source: typeof fetch = async (input, init) => {
    const result = await base(input, init);
    if (!String(input).includes("/campaigns?")) return result;
    const page = z
      .object({
        data: z.array(z.record(z.string(), z.json())),
        pagination: z.json(),
      })
      .parse(await result.json());
    return Response.json({
      ...page,
      data: [
        ...page.data,
        {
          ...page.data[0],
          id: "campaign2",
          name: "New program",
          attribution: "first_click",
        },
      ],
    });
  };
  await driveConnector(t, next.id, source);
  expect((await status(t, next)).sourceAccount).toBe(account);
  await confirmTerms(next);
  await approve(next);
  await driveConnector(t, next.id, source);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(1);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(1);
});

it("rejects account-label overrides for sources with automatic identity", async () => {
  const ctx = await connectorContext(t);
  const response = await t.app.request(
    `${ctx.base}/connectors`,
    asUser(ctx.cookie, "POST", {
      id: crypto.randomUUID(),
      source: "rewardful",
      apiKey: "source-key",
      accountId: "different-label",
    }),
  );
  expect(response.status).toBe(400);
});

it("requires reconciliation when a native referrer was already imported with another account label", async () => {
  const ctx = await connectorContext(t);
  await t.deps.db.insert(migrationRecords).values({
    workspaceId: ctx.workspaceId,
    source: "rewardful",
    sourceAccount: "old-csv-label",
    livemode: false,
    kind: "promoter",
    externalId: "promoter1",
    targetId: crypto.randomUUID(),
    fingerprint: "previous-import",
  });
  await driveConnector(t, ctx.id, rewardfulSource());
  await confirmTerms(ctx);
  await approve(ctx);
  await driveConnector(t, ctx.id, rewardfulSource());
  expect(
    (await status(t, ctx)).issues.some((i) =>
      i.message.includes("previous import"),
    ),
  ).toBe(true);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(0);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(0);
});
