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

function promoter(id: number) {
  return {
    id,
    email: `partner-${id}@firstpromoter.example`,
    name: `Partner ${id}`,
    balances: {},
    promoter_campaigns: [
      {
        id: 100 + id,
        campaign_id: 4210,
        promoter_id: id,
        state: "accepted",
        ref_token: `partner-${id}`,
        campaign: { id: 4210, name: "Gold Affiliates" },
      },
    ],
  };
}

/** Affiliates with one link each, counting the per-affiliate lookups. */
function accountWithLinks(ids: number[]) {
  const lookups: string[] = [];
  const account = firstpromoterSource({ promoters: ids.map(promoter) });
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith("/referral_links")) return account(input, init);
    lookups.push(url.pathname);
    const id = url.pathname.split("/").at(-2);
    return Promise.resolve(
      Response.json([
        {
          id: `link-${id}`,
          url: `https://merchant.example/?deal=partner-${id}`,
          campaign: { id: 4210 },
        },
      ]),
    );
  };
  return { fetch, lookups };
}

async function switchNow(
  ctx: Awaited<ReturnType<typeof firstpromoterContext>>,
) {
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
}

const links = () =>
  t.deps.db
    .select()
    .from(migrationConnectorRecords)
    .where(eq(migrationConnectorRecords.kind, "link"));

it("switches on the summary's lookups: every list read again, no affiliate looked up twice", async () => {
  const ctx = await firstpromoterContext(t);
  const source = accountWithLinks([1]);
  await driveConnector(t, ctx.id, source.fetch);
  expect(source.lookups).toHaveLength(1);
  expect(await links()).toHaveLength(1);

  await switchNow(ctx);
  await driveConnector(t, ctx.id, source.fetch);

  expect(source.lookups).toHaveLength(1);
  expect(await links()).toHaveLength(1);
  expect((await status(t, ctx)).cutoverAt).not.toBeNull();
});

it("looks up the links of an affiliate who joined after the summary", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, accountWithLinks([1]).fetch);

  await switchNow(ctx);
  const later = accountWithLinks([1, 2]);
  await driveConnector(t, ctx.id, later.fetch);

  expect(later.lookups).toEqual(["/api/v2/company/promoters/2/referral_links"]);
  expect(await links()).toHaveLength(2);
});
