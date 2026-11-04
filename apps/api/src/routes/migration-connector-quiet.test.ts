import { programs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  confirmAttribution,
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

// A company trying an import out switches without emailing its affiliates:
// the programs the import brings in keep commission emails off until the
// company turns them on.

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

async function switchImport(body: { commissionEmails?: boolean }) {
  const source = rewardfulSource();
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, source);
  await confirmAttribution(t, ctx, source);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
      ...body,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source);
  return ctx;
}

/** Each program's setting: the workspace's own, and Rewardful's campaign. */
const settings = () =>
  t.deps.db
    .select({
      name: programs.name,
      commissionEmails: programs.commissionEmails,
    })
    .from(programs)
    .orderBy(programs.createdAt);

it("imports programs that don't email affiliates when the switch says so", async () => {
  const ctx = await switchImport({ commissionEmails: false });
  // Only the imported program; the workspace's own is left as it was.
  expect(await settings()).toEqual([
    expect.objectContaining({ commissionEmails: true }),
    { name: "Source partners", commissionEmails: false },
  ]);

  // The company turns them on when it's ready.
  const [, program] = await t.deps.db
    .select()
    .from(programs)
    .orderBy(programs.createdAt);
  const changed = await t.app.request(
    `/v1/workspaces/${ctx.workspaceId}/programs/${program?.id}`,
    asUser(ctx.cookie, "PATCH", { commissionEmails: true }),
  );
  expect(changed.status).toBe(200);
  expect(await changed.json()).toMatchObject({ commissionEmails: true });
});

it("emails affiliates by default", async () => {
  await switchImport({});
  expect(await settings()).toEqual([
    expect.objectContaining({ commissionEmails: true }),
    { name: "Source partners", commissionEmails: true },
  ]);
});
