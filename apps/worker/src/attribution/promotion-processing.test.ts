import {
  createDb,
  providerEvents,
  referrals,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { revokeConnection, StripeConnectionInactiveError } from "@dop/stripe";
import {
  authenticationError,
  fakeStripe,
  permissionError,
} from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  netOf,
} from "../test/commission-harness.ts";
import { storeEvent } from "../test/fixtures.ts";
import { seedPromotionProgram } from "../test/promotion-code-harness.ts";
import { invoice, refund } from "../test/stripe-objects.ts";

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

  it.each(["authentication", "inactive", "unexpanded", "revoked"])(
    "keeps the original invoice retryable after %s discount access",
    async (failure) => {
      const { workspaceId } = await seedPromotionProgram(db);
      const event = await storeEvent(db, {
        type: "invoice.paid",
        object: invoice({ discounts: ["di_ada"] }),
      });
      if (failure === "revoked")
        await revokeConnection(db, {
          by: { workspaceId },
          livemode: false,
          reason: "key_rejected",
          at: new Date(),
        });
      const stripeFor = async (id: string) => {
        const [row] = await db
          .select()
          .from(stripeConnections)
          .where(eq(stripeConnections.id, id));
        if (row?.apiKeyCiphertext === "replacement")
          return fakeStripe(() => ({
            status: 200,
            body: {
              discounts: [
                { id: "di_replacement", promotion_code: "promo_other" },
                { id: "di_ada", promotion_code: "promo_ada" },
              ],
            },
          }))("rk_test_replaced");
        if (failure === "inactive") throw new StripeConnectionInactiveError(id);
        if (failure === "unexpanded")
          return fakeStripe(() => ({
            status: 200,
            body: { discounts: ["di_ada"] },
          }))("rk_test_partial");
        return fakeStripe(() => authenticationError)("rk_test_old");
      };
      const run = () =>
        processStripeEvent({ db, logger, hashIp, stripeFor }, event.id);
      await expect(run()).rejects.toThrow();
      expect(await db.select().from(providerEvents)).toMatchObject([
        { processedAt: null, workspaceId, payload: event.payload },
      ]);
      expect(await allCommissions(db)).toEqual([]);
      await db
        .update(stripeConnections)
        .set({
          status: "active",
          revocationReason: null,
          revokedAt: null,
          connectedAt: new Date(),
          apiKeyCiphertext: "replacement",
        })
        .where(eq(stripeConnections.workspaceId, workspaceId));
      expect(await run()).toBe("processed");
      expect(await run()).toBe("already_processed");
      expect(await allCommissions(db)).toMatchObject([{ amount: 980n }]);
    },
  );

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

it.each([
  { type: "invoice.paid", amount: 1176, net: 784n },
  { type: "customer.subscription.created", amount: 3528, net: 392n },
])(
  "recovers a partial $type discount reference with a $amount refund",
  async ({ type, amount, net }) => {
    await seedPromotionProgram(db);
    const paid = invoice({ payment_intent: "pi_1" });
    const event = await storeEvent(db, {
      type,
      object:
        type === "invoice.paid"
          ? { ...paid, discounts: [{ id: "di_ada" }] }
          : {
              id: "sub_1",
              created: paid.created,
              customer: paid.customer,
              discount: "di_ada",
            },
    });
    let working = false;
    const stripeFor = async () =>
      fakeStripe(() =>
        working
          ? {
              status: 200,
              body: {
                discounts: [
                  { id: "di_ada", promotion_code: { id: "promo_ada" } },
                  { id: "di_other", promotion_code: "promo_other" },
                ],
              },
            }
          : authenticationError,
      )("rk_test_local");
    const run = () =>
      processStripeEvent({ db, logger, hashIp, stripeFor }, event.id);
    if (type === "invoice.paid")
      await deliver(db, "refund.created", refund({ amount }));
    await expect(run()).rejects.toThrow();
    if (type === "customer.subscription.created") {
      await deliver(db, "invoice.paid", paid);
      await deliver(db, "refund.created", refund({ amount }));
    }
    expect(await allCommissions(db)).toHaveLength(0);
    working = true;
    expect(await run()).toBe("processed");
    expect(await run()).toBe("already_processed");
    const rows = await allCommissions(db);
    expect(rows).toMatchObject([{ amount: 980n }]);
    expect(await netOf(db, rows[0]?.id ?? "")).toBe(net);
  },
);
