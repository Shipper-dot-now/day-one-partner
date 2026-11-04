import { migrationConnectorRecords, migrationConnectors } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { processConnector } from "@dop/migrations/connectors";
import { eq } from "drizzle-orm";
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

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

type Context = Awaited<ReturnType<typeof connectorContext>>;

function restart(ctx: Context) {
  return t.app.request(
    `${ctx.base}/connectors/${ctx.id}/restart`,
    asUser(ctx.cookie, "POST"),
  );
}

const savedRecords = () => t.deps.db.select().from(migrationConnectorRecords);

it("reads the account again from the beginning, forgetting confirmed answers", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  // The owner chooses last click over the first-click default.
  const chosen = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/terms`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      attribution: "last_click",
      confirmMatchingTerms: true,
    }),
  );
  expect(chosen.status).toBe(200);
  await driveConnector(t, ctx.id, rewardfulSource());
  const [confirmed] = (await status(t, ctx)).programs;
  expect(confirmed?.rule?.attribution).toBe("last_click");

  const response = await restart(ctx);
  expect(response.status).toBe(202);
  expect(await response.json()).toMatchObject({
    status: "discovering",
    phase: "discover",
    error: null,
  });
  expect(await savedRecords()).toEqual([]);

  await driveConnector(t, ctx.id, rewardfulSource());
  const again = await status(t, ctx);
  expect(again.status).toBe("ready");
  expect(again.programs[0]?.rule?.attribution).toBe("first_click");
});

it("saves nothing from a step that was already running", async () => {
  const ctx = await connectorContext(t);
  const [before] = await t.deps.db
    .select()
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, ctx.id));
  if (!before) throw new Error("Expected connector");
  expect((await restart(ctx)).status).toBe(202);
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
    { connectorId: ctx.id, step: before.step },
    new AbortController().signal,
  );
  expect(await savedRecords()).toEqual([]);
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

  const response = await restart(ctx);
  expect(response.status).toBe(409);
  expect(await response.text()).toContain("Retry continues it instead");
  expect((await status(t, ctx)).status).toBe("completed");
  expect(await savedRecords()).toEqual(records);
});
