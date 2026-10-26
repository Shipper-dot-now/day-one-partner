import { slugify } from "@dop/core";
import { affiliates, organization, programs } from "@dop/db";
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

const imported = () =>
  t.deps.db.select().from(programs).where(eq(programs.name, "Gold Affiliates"));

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

it("copies a FirstPromoter first-sale step as an initial rate and creates the program", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, firstpromoterSource());
  const summary = await status(t, ctx);
  expect(summary.programs).toEqual([
    expect.objectContaining({
      name: "Gold Affiliates",
      issues: [],
      blockingReasons: [],
      rule: expect.objectContaining({
        basisPoints: 3000,
        duration: "lifetime",
        cookieDays: 60,
        holdDays: 30,
        attribution: "last_click",
        initialReward: { basisPoints: 5000, payments: 1 },
      }),
    }),
  ]);
  // A readable slug someone already took gets a number instead.
  const [workspace] = await t.deps.db
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, ctx.workspaceId));
  const slug = slugify(`${workspace?.name} Gold Affiliates`, 40);
  await t.deps.db.insert(programs).values({
    workspaceId: ctx.workspaceId,
    name: "Taken",
    slug,
    websiteUrl: "https://example.com",
    commissionType: "percentage",
    commissionBasisPoints: 1000,
  });
  // Live counters change between the summary and the switch; terms don't.
  await switchNow(ctx);
  await driveConnector(t, ctx.id, firstpromoterSource({ stats: 128 }));
  const [program] = await imported();
  expect(program).toMatchObject({
    name: "Gold Affiliates",
    slug: `${slug}-2`,
    commissionType: "percentage",
    commissionBasisPoints: 3000,
    commissionInitialBasisPoints: 5000,
    commissionInitialPayments: 1,
    commissionDuration: "lifetime",
    holdDays: 30,
  });
  const members = await t.deps.db.select().from(affiliates);
  expect(members.map((m) => m.programId)).toEqual([program?.id]);
});

it("returns to the summary when the source reward changes before the switch", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, firstpromoterSource());
  await switchNow(ctx);
  await driveConnector(t, ctx.id, firstpromoterSource({ recurring: 25 }));
  const result = await status(t, ctx);
  expect(result.status).toBe("ready");
  expect(result.programs[0]?.rule?.basisPoints).toBe(2500);
  expect(await imported()).toEqual([]);
});
