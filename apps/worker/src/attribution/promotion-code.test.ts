import {
  affiliates,
  createDb,
  promotionCodeAssignments,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { allCommissions, deliver, netOf } from "../test/commission-harness.ts";
import {
  PROMOTION_ASSIGNED_AT as assignedAt,
  seedPromotionProgram,
} from "../test/promotion-code-harness.ts";
import {
  invoice,
  refund,
  renewal,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";
import { promotionCodeIds } from "./promotion-code.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(close);
const seed = () => seedPromotionProgram(db);
const discounts = [{ promotion_code: "promo_ada" }];
const checkout = () => ({
  ...subscriptionCheckout(""),
  client_reference_id: null,
  discounts,
});

describe("promotion code attribution", () => {
  it("recognizes promotion references but never coupons or discount IDs", () => {
    expect(
      promotionCodeIds({
        discounts: [
          "di_1",
          { coupon: "promo_ada" },
          { promotion_code: { id: "promo_ada" } },
        ],
      }),
    ).toEqual(["promo_ada"]);
  });

  it("earns on invoices, renewals and refunds without a link", async () => {
    const { assignment } = await seed();
    await deliver(
      db,
      "invoice.paid",
      invoice({ discounts, payment_intent: "pi_1" }),
    );
    await deliver(db, "invoice.paid", renewal("in_2", 1));
    const commissions = await allCommissions(db);
    expect(commissions).toHaveLength(2);
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({
        source: "promotion_code",
        promotionCodeAssignmentId: assignment.id,
      }),
    ]);
    await deliver(db, "refund.created", refund());
    expect(await netOf(db, commissions[0]?.id ?? "")).toBe(0n);
    expect(await netOf(db, commissions[1]?.id ?? "")).toBe(980n);
  });

  it("recovers invoices and refunds delivered before checkout", async () => {
    await seed();
    await deliver(db, "refund.created", refund());
    await deliver(db, "invoice.paid", invoice({ payment_intent: "pi_1" }));
    expect(await allCommissions(db)).toHaveLength(0);
    await deliver(db, "checkout.session.completed", checkout());
    const commissions = await allCommissions(db);
    expect(commissions).toHaveLength(1);
    expect(await netOf(db, commissions[0]?.id ?? "")).toBe(0n);
    await deliver(db, "checkout.session.completed", checkout());
    expect(await allCommissions(db)).toHaveLength(1);
  });

  it("attributes expanded subscription discounts", async () => {
    await seed();
    await deliver(db, "customer.subscription.created", {
      id: "sub_1",
      customer: "cus_1",
      created: invoice().created,
      discounts: [{ promotion_code: { id: "promo_ada" } }],
    });
    await deliver(db, "invoice.paid", invoice());
    expect(await allCommissions(db)).toHaveLength(1);
  });

  it("attributes guest one-off Checkout and applies earlier refunds", async () => {
    await seed();
    await deliver(db, "refund.created", refund());
    await deliver(db, "checkout.session.completed", {
      ...checkout(),
      mode: "payment",
      invoice: null,
      customer: null,
      payment_intent: "pi_1",
    });
    const commissions = await allCommissions(db);
    expect(commissions).toHaveLength(1);
    expect(await netOf(db, commissions[0]?.id ?? "")).toBe(0n);
  });

  it("gives explicit referral precedence within checkout", async () => {
    const { click } = await seed();
    await deliver(db, "checkout.session.completed", {
      ...checkout(),
      client_reference_id: click.id,
    });
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({
        source: "checkout",
        clickId: click.id,
        promotionCodeAssignmentId: null,
      }),
    ]);
  });

  it("keeps existing customer attribution", async () => {
    const { click } = await seed();
    await deliver(db, "customer.created", {
      id: "cus_1",
      metadata: { dop_referral: click.id },
    });
    await deliver(db, "checkout.session.completed", checkout());
    expect(await db.select().from(referrals)).toEqual([
      expect.objectContaining({ source: "customer_metadata" }),
    ]);
  });

  it.each([
    ["live mode", { livemode: true }],
    ["different account", { stripeAccountId: "acct_other" }],
    ["disabled code", { disabledAt: assignedAt }],
    ["code assigned after event", { assignedAt: new Date("2100-01-01") }],
  ])("does not credit %s", async (_, values) => {
    const { assignment } = await seed();
    await db
      .update(promotionCodeAssignments)
      .set(values)
      .where(eq(promotionCodeAssignments.id, assignment.id));
    await deliver(db, "checkout.session.completed", checkout());
    expect(await db.select().from(referrals)).toHaveLength(0);
  });

  it("does not credit a suspended affiliate", async () => {
    const { affiliate } = await seed();
    await db
      .update(affiliates)
      .set({ status: "suspended" })
      .where(eq(affiliates.id, affiliate.id));
    await deliver(db, "checkout.session.completed", checkout());
    expect(await db.select().from(referrals)).toHaveLength(0);
  });

  it("does not backfill payments before assignment", async () => {
    await seed();
    await deliver(
      db,
      "invoice.paid",
      invoice({
        created: 1_770_000_000,
        status_transitions: { paid_at: 1_770_000_000 },
      }),
    );
    await deliver(db, "checkout.session.completed", checkout());
    expect(await allCommissions(db)).toHaveLength(0);
  });
});
