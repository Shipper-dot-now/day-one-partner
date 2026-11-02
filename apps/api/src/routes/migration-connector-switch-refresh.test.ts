import { migrationConnectorRecords } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { driveConnector, status } from "../test/connector-source.ts";
import {
  firstpromoterContext,
  firstpromoterSource,
} from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** One affiliate with one link, counting the per-affiliate link lookups. */
function accountWithLink() {
  const lookups: string[] = [];
  const account = firstpromoterSource({
    promoters: [
      {
        id: 1,
        email: "partner-1@firstpromoter.example",
        name: "Partner 1",
        balances: {},
        promoter_campaigns: [
          {
            id: 101,
            campaign_id: 4210,
            promoter_id: 1,
            state: "accepted",
            ref_token: "partner-1",
            campaign: { id: 4210, name: "Gold Affiliates" },
          },
        ],
      },
    ],
  });
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith("/referral_links")) return account(input, init);
    lookups.push(url.pathname);
    return Promise.resolve(
      Response.json([
        {
          id: "link-1",
          url: "https://merchant.example/?deal=partner-1",
          campaign: { id: 4210 },
        },
      ]),
    );
  };
  return { fetch, lookups };
}

const links = () =>
  t.deps.db
    .select()
    .from(migrationConnectorRecords)
    .where(eq(migrationConnectorRecords.kind, "link"));

it("switches on the summary's lookups: every list read again, no affiliate looked up twice", async () => {
  const ctx = await firstpromoterContext(t);
  const source = accountWithLink();
  await driveConnector(t, ctx.id, source.fetch);
  expect(source.lookups).toHaveLength(1);
  expect(await links()).toHaveLength(1);

  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source.fetch);

  expect(source.lookups).toHaveLength(1);
  expect(await links()).toHaveLength(1);
  expect((await status(t, ctx)).cutoverAt).not.toBeNull();
});
