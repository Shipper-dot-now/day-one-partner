import { migrationConnectorRecords, migrationConnectors } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { processConnector } from "@dop/migrations/connectors";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  confirmAttribution,
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import {
  createTestApp,
  createWorkspace,
  type TestApp,
} from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

type Context = Awaited<ReturnType<typeof connectorContext>>;

function remove(ctx: Context, base = ctx.base) {
  return t.app.request(
    `${base}/connectors/${ctx.id}`,
    asUser(ctx.cookie, "DELETE"),
  );
}

const connectors = () => t.deps.db.select().from(migrationConnectors);
const savedRecords = () => t.deps.db.select().from(migrationConnectorRecords);

it("deletes an import before the switch, with everything it read", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  expect((await savedRecords()).length).toBeGreaterThan(0);

  expect((await remove(ctx)).status).toBe(204);
  expect(await connectors()).toEqual([]);
  expect(await savedRecords()).toEqual([]);
  const after = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}`,
    asUser(ctx.cookie, "GET"),
  );
  expect(after.status).toBe(404);
});

it("stops an import that is still reading: its running step saves nothing", async () => {
  const ctx = await connectorContext(t);
  const [running] = await connectors();
  if (!running) throw new Error("Expected connector");
  expect((await remove(ctx)).status).toBe(204);
  await processConnector(
    {
      ...t.deps,
      decrypt: t.cipher.decrypt,
      verifyStripeCustomer: () => Promise.reject(new Error("Unexpected")),
      findStripePromotionCode: () => Promise.reject(new Error("Unexpected")),
      findStripeCustomerByEmail: () => Promise.reject(new Error("Unexpected")),
      listStripeCustomers: () => Promise.reject(new Error("Unexpected")),
      webUrl: t.deps.urls.web,
      fetch: rewardfulSource(),
    },
    { connectorId: ctx.id, step: running.step },
    new AbortController().signal,
  );
  expect(await savedRecords()).toEqual([]);
});

it("can't be deleted from another workspace", async () => {
  const ctx = await connectorContext(t);
  const other = await createWorkspace(
    t.app,
    ctx.cookie,
    `other-${crypto.randomUUID()}`,
  );
  const response = await remove(ctx, `/v1/workspaces/${other}/migrations`);
  expect(response.status).toBe(404);
  expect(await connectors()).toHaveLength(1);
});

it("refuses once the switch has moved affiliates and balances", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  await confirmAttribution(t, ctx, rewardfulSource());
  const switched = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(switched.status).toBe(202);
  await driveConnector(t, ctx.id, rewardfulSource());
  const records = await savedRecords();

  const response = await remove(ctx);
  expect(response.status).toBe(409);
  expect(await response.text()).toContain("Dismiss hides it instead");
  expect(await savedRecords()).toEqual(records);
  expect((await status(t, ctx)).status).toBe("completed");
});
