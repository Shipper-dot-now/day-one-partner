import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { driveConnector, status } from "../test/connector-source.ts";
import {
  firstpromoterContext,
  firstpromoterSource,
} from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

function promoter(id: number, archivedAt: string | null) {
  return {
    id,
    email: `partner-${id}@firstpromoter.example`,
    name: `Partner ${id}`,
    archived_at: archivedAt,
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

it("counts archived affiliates apart from active ones, as the source does", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(
    t,
    ctx.id,
    firstpromoterSource({
      promoters: [promoter(1, null), promoter(2, "2026-06-01T00:00:00Z")],
    }),
  );
  expect((await status(t, ctx)).counts).toMatchObject({
    promoters: 1,
    archivedPromoters: 1,
  });
});
