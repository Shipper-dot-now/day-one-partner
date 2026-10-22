import { createDb, providerEvents, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { fakeStripe, permissionError } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, hashIp } from "../test/commission-harness.ts";
import { storeEvent } from "../test/fixtures.ts";
import { seedPromotionProgram } from "../test/promotion-code-harness.ts";
import { invoice } from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(close);

describe("processing expanded Stripe promotion discounts", () => {
  it("uses the owning account's client and preserves raw event through duplicate processing", async () => {
    const seeded = await seedPromotionProgram(db);
    const event = await storeEvent(db, {
      type: "invoice.paid",
      object: invoice({ discounts: ["di_ada"] }),
    });
    const stripeFor = () =>
      Promise.resolve(
        fakeStripe(() => ({
          status: 200,
          body: { discounts: [{ id: "di_ada", promotion_code: "promo_ada" }] },
        }))("rk_test_fixture"),
      );
    expect(
      await processStripeEvent({ db, logger, hashIp, stripeFor }, event.id),
    ).toBe("processed");
    expect(
      await processStripeEvent({ db, logger, hashIp, stripeFor }, event.id),
    ).toBe("already_processed");
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({
        affiliateId: seeded.affiliate.id,
        source: "promotion_code",
      }),
    ]);
    expect(await allCommissions(db)).toHaveLength(1);
    const [stored] = await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.id, event.id));
    expect(stored?.payload).toEqual(event.payload);
  });

  it("retries provider failures before writing any money", async () => {
    await seedPromotionProgram(db);
    const event = await storeEvent(db, {
      type: "invoice.paid",
      object: invoice({ discounts: ["di_ada"] }),
    });
    const stripeFor = () =>
      Promise.resolve(fakeStripe(() => permissionError)("rk_test_fixture"));
    await expect(
      processStripeEvent({ db, logger, hashIp, stripeFor }, event.id),
    ).rejects.toThrow();
    expect(await allCommissions(db)).toHaveLength(0);
    expect(await db.select().from(referrals)).toHaveLength(0);
    const [stored] = await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.id, event.id));
    expect(stored?.processedAt).toBeNull();
    expect(stored?.lastError).toBeTruthy();
  });
});
