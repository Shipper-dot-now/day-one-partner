import {
  affiliates,
  migrationConnectorRecords,
  programs,
  promotionCodeAssignments,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { PromotionCodeLookup } from "@dop/migrations/connectors";
import { and, eq } from "drizzle-orm";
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

/** The connected Stripe account's promotion codes, by the code typed. */
const stripeCodes =
  (codes: Record<string, PromotionCodeLookup>) => (_c: string, code: string) =>
    Promise.resolve(codes[code] ?? { status: "missing" as const });

async function importWith(
  source: typeof fetch,
  findStripePromotionCode: ReturnType<typeof stripeCodes>,
) {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, source);
  await confirmAttribution(t, ctx, source);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source, { findStripePromotionCode });
  return ctx;
}

async function affiliateNotes() {
  const [row] = await t.deps.db
    .select({ issues: migrationConnectorRecords.issues })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.kind, "promoter"),
        eq(migrationConnectorRecords.externalId, "promoter1"),
      ),
    );
  return (row?.issues ?? []).join(" ");
}

it("gives an imported affiliate the discount codes Stripe confirms", async () => {
  await importWith(
    rewardfulSource({ coupons: ["ADA20", "OLDCODE"] }),
    stripeCodes({
      ADA20: {
        status: "found",
        id: "promo_ada20",
        code: "ADA20",
        livemode: false,
      },
    }),
  );
  const [affiliate] = await t.deps.db.select().from(affiliates);
  expect(await t.deps.db.select().from(promotionCodeAssignments)).toEqual([
    expect.objectContaining({
      affiliateId: affiliate?.id,
      stripePromotionCodeId: "promo_ada20",
      code: "ADA20",
      livemode: false,
    }),
  ]);
  expect(await affiliateNotes()).toContain(
    "Discount code OLDCODE isn't an active promotion code",
  );
});

it("leaves a note when the Stripe key can't read promotion codes", async () => {
  await importWith(
    rewardfulSource({ coupons: ["ADA20"] }),
    stripeCodes({ ADA20: { status: "unreadable" } }),
  );
  expect(await t.deps.db.select().from(promotionCodeAssignments)).toEqual([]);
  expect(await affiliateNotes()).toContain('"Promotion codes: Read"');
});

it("never assigns a code from the other Stripe mode", async () => {
  await importWith(
    rewardfulSource({ coupons: ["ADA20"] }),
    stripeCodes({
      ADA20: {
        status: "found",
        id: "promo_live",
        code: "ADA20",
        livemode: true,
      },
    }),
  );
  expect(await t.deps.db.select().from(promotionCodeAssignments)).toEqual([]);
  expect(await affiliateNotes()).toContain("isn't an active promotion code");
});

it("gives the imported program the discount Rewardful gave referred customers", async () => {
  await importWith(
    rewardfulSource({ customerCoupon: "WELCOME10" }),
    stripeCodes({}),
  );
  const [program] = await t.deps.db
    .select({ coupon: programs.customerCouponId })
    .from(programs)
    .where(eq(programs.name, "Source partners"));
  expect(program?.coupon).toBe("WELCOME10");
});
