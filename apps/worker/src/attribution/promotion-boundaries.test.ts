import {
  createDb,
  promotionCodeAssignments,
  providerEvents,
  referrals,
} from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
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
import {
  dispute,
  invoice,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(close);
const checkout = {
  ...subscriptionCheckout(""),
  client_reference_id: null,
  discounts: [{ promotion_code: "promo_ada" }],
};

async function deliverAt(created: number) {
  const event = await storeEvent(db, {
    type: "checkout.session.completed",
    object: checkout,
  });
  await db
    .update(providerEvents)
    .set({ payload: { created, data: { object: checkout } } })
    .where(eq(providerEvents.id, event.id));
  return processStripeEvent({ db, logger, hashIp }, event.id);
}

describe("promotion attribution boundaries", () => {
  it("honors historical disabled bounds on delayed events", async () => {
    const { assignment } = await seedPromotionProgram(db);
    await db
      .update(promotionCodeAssignments)
      .set({ disabledAt: new Date(1_790_000_002_000) })
      .where(eq(promotionCodeAssignments.id, assignment.id));
    await deliverAt(1_790_000_001);
    expect(await db.select().from(referrals)).toHaveLength(1);
  });

  it.each([1_779_999_999, 1_790_000_002])(
    "rejects events outside assignment lifetime: %s",
    async (created) => {
      const { assignment } = await seedPromotionProgram(db);
      await db
        .update(promotionCodeAssignments)
        .set({ disabledAt: new Date(1_790_000_002_000) })
        .where(eq(promotionCodeAssignments.id, assignment.id));
      await deliverAt(created);
      expect(await db.select().from(referrals)).toHaveLength(0);
    },
  );

  it("never credits a matching code assigned in another workspace", async () => {
    const { assignment } = await seedPromotionProgram(db);
    const other = await seedWorkspace(db);
    await db
      .update(promotionCodeAssignments)
      .set({ workspaceId: other.workspaceId })
      .where(eq(promotionCodeAssignments.id, assignment.id));
    await deliverAt(1_790_000_001);
    expect(await db.select().from(referrals)).toHaveLength(0);
  });

  it("does not choose between multiple assigned promotion codes", async () => {
    const { assignment } = await seedPromotionProgram(db);
    await db.insert(promotionCodeAssignments).values({
      ...assignment,
      id: crypto.randomUUID(),
      stripePromotionCodeId: "promo_other",
    });
    await deliver(db, "checkout.session.completed", {
      ...checkout,
      discounts: [...checkout.discounts, { promotion_code: "promo_other" }],
    });
    expect(await db.select().from(referrals)).toHaveLength(0);
  });

  it("applies earlier disputes and later reinstatement without duplicate commissions", async () => {
    await seedPromotionProgram(db);
    await deliver(db, "charge.dispute.funds_withdrawn", dispute());
    await deliver(
      db,
      "invoice.paid",
      invoice({ discounts: checkout.discounts, payment_intent: "pi_1" }),
    );
    const [commission] = await allCommissions(db);
    if (!commission) throw new Error("missing commission");
    expect(await netOf(db, commission.id)).toBe(0n);
    await deliver(
      db,
      "charge.dispute.funds_reinstated",
      dispute({ status: "won" }),
    );
    expect(await netOf(db, commission.id)).toBe(980n);
    await deliver(
      db,
      "invoice.paid",
      invoice({ discounts: checkout.discounts, payment_intent: "pi_1" }),
    );
    expect(await allCommissions(db)).toHaveLength(1);
    expect(await netOf(db, commission.id)).toBe(980n);
  });
});
