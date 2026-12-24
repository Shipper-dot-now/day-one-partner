import { createDb, promotionCodeAssignments, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { revokeConnection } from "@dop/stripe";
import { fakeStripe } from "@dop/stripe/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { resolveEventDiscounts } from "./resolve-discounts.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(close);

async function seedWithCode() {
  const seeded = await seedProgram(db);
  await db.insert(promotionCodeAssignments).values({
    workspaceId: seeded.workspaceId,
    programId: seeded.program.id,
    affiliateId: seeded.affiliate.id,
    stripeAccountId: "acct_merchant",
    livemode: false,
    stripePromotionCodeId: "promo_original",
    code: "ADA20",
  });
  return seeded;
}

describe("historical discount expansion", () => {
  it.each(["invoice.paid", "customer.subscription.created"])(
    "resolves only original discount IDs for %s",
    async (type) => {
      await seedWithCode();
      const event = await storeEvent(db, {
        type,
        object: { id: "object_1", discounts: ["di_original"] },
      });
      const stripeFor = async () =>
        fakeStripe((request) => {
          expect(request.query.get("expand[0]")).toBe("discounts");
          return {
            status: 200,
            body: {
              discounts: [
                { id: "di_original", promotion_code: "promo_original" },
                { id: "di_replacement", promotion_code: "promo_other" },
              ],
            },
          };
        })("rk_test_fixture");
      expect(await resolveEventDiscounts({ db, event, stripeFor })).toEqual([
        "promo_original",
      ]);
    },
  );

  it("refuses to pass empty discounts to posting while a key is rejected", async () => {
    const { workspaceId } = await seedWithCode();
    const event = await storeEvent(db, {
      type: "invoice.paid",
      object: { id: "in_1", discounts: ["di_original"] },
    });
    await revokeConnection(db, {
      by: { workspaceId },
      livemode: false,
      reason: "key_rejected",
      at: new Date(),
    });
    await expect(resolveEventDiscounts({ db, event })).rejects.toThrow(
      "rejected",
    );
  });

  it("never substitutes a changed subscription discount", async () => {
    await seedWithCode();
    const event = await storeEvent(db, {
      type: "customer.subscription.created",
      object: { id: "sub_1", discounts: ["di_original"] },
    });
    const stripeFor = async () =>
      fakeStripe(() => ({
        status: 200,
        body: {
          discounts: [{ id: "di_replacement", promotion_code: "promo_other" }],
        },
      }))("rk_test_fixture");
    expect(await resolveEventDiscounts({ db, event, stripeFor })).toEqual([]);
  });

  it("never calls Stripe for explicit promotion references", async () => {
    await seedWithCode();
    const event = await storeEvent(db, {
      type: "invoice.paid",
      object: { id: "in_1", discounts: [{ promotion_code: "promo_original" }] },
    });
    const stripeFor = () => {
      throw new Error("unexpected provider request");
    };
    expect(await resolveEventDiscounts({ db, event, stripeFor })).toEqual([]);
  });

  it("does not resolve an unrelated account", async () => {
    await seedWithCode();
    const [event] = await db
      .insert(providerEvents)
      .values({
        provider: "stripe",
        providerEventId: "evt_other",
        providerAccountId: "acct_other",
        livemode: false,
        type: "invoice.paid",
        payload: { data: { object: { id: "in_1", discounts: ["di_1"] } } },
      })
      .returning();
    if (!event) throw new Error("missing event");
    const stripeFor = () => {
      throw new Error("unexpected provider request");
    };
    expect(await resolveEventDiscounts({ db, event, stripeFor })).toEqual([]);
  });
});

it.each([
  { discounts: [] },
  { discounts: [{ id: "di_original" }] },
  { discounts: [{ id: "di_new", promotion_code: "promo_original" }] },
])("retries incomplete invoice expansion %#", async ({ discounts }) => {
  await seedWithCode();
  const event = await storeEvent(db, {
    type: "invoice.paid",
    object: { id: "in_1", discounts: ["di_original"] },
  });
  const stripeFor = async () =>
    fakeStripe(() => ({ status: 200, body: { discounts } }))("rk_test_fixture");
  await expect(resolveEventDiscounts({ db, event, stripeFor })).rejects.toThrow(
    "expand",
  );
});

it("accepts a positively identified coupon without a promotion code", async () => {
  await seedWithCode();
  const event = await storeEvent(db, {
    type: "invoice.paid",
    object: { id: "in_1", discounts: ["di_original"] },
  });
  const stripeFor = async () =>
    fakeStripe(() => ({
      status: 200,
      body: { discounts: [{ id: "di_original", promotion_code: null }] },
    }))("rk_test_fixture");
  expect(await resolveEventDiscounts({ db, event, stripeFor })).toEqual([]);
});
