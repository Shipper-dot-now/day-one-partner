import { signupEmailHash } from "@dop/core";
import {
  createDb,
  ledgerEntries,
  providerConnections,
  providerEvents,
  referrals,
  signups,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import {
  deliverProvider,
  paddleAdjustment,
  paddleTransaction,
  polarOrder,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import { POLAR_DISPUTE_EVENT } from "./polar.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });

beforeEach(() => resetDatabase(url));
afterAll(() => close());

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

const paddle = (type: string, data: Record<string, unknown>, at?: string) =>
  deliverProvider(db, {
    provider: "paddle",
    type,
    data,
    ...(at ? { occurredAt: at } : {}),
  });

async function onlyCommission() {
  const [commission, ...others] = await allCommissions(db);
  if (!commission || others.length) throw new Error("expected one commission");
  return commission;
}

describe("Paddle", () => {
  it("credits the referral passed at checkout and earns on every payment, tax out", async () => {
    const { click, affiliate } = await seedProviderProgram(db, "paddle", {
      program: { commissionDuration: "lifetime" },
    });
    await paddle(
      "transaction.completed",
      paddleTransaction({
        custom_data: { dop_referral: click.id },
        paidAt: daysAgo(30),
      }),
    );
    // The renewal carries the same custom data; the customer is enough.
    await paddle(
      "transaction.completed",
      paddleTransaction({ id: "txn_2", paidAt: daysAgo(0) }),
    );

    const [referral] = await db.select().from(referrals);
    expect(referral).toMatchObject({
      provider: "paddle",
      providerCustomerId: "ctm_1",
      stripeCustomerId: null,
      affiliateId: affiliate.id,
      source: "checkout",
    });
    const earned = await allCommissions(db);
    expect(
      earned.map((c) => [c.provider, c.providerPaymentId, c.amount]),
    ).toEqual([
      ["paddle", "txn_1", 2000n],
      ["paddle", "txn_2", 2000n],
    ]);
    expect(earned[0]).toMatchObject({
      paidAmount: 12000n,
      baseAmount: 10000n,
      saleCurrency: "EUR",
      stripeInvoiceId: null,
    });
  });

  it("earns once however many times a payment arrives", async () => {
    const { click } = await seedProviderProgram(db, "paddle");
    const sale = paddleTransaction({ custom_data: { dop_referral: click.id } });
    await paddle("transaction.completed", sale);
    await paddle("transaction.completed", sale);
    expect(await allCommissions(db)).toHaveLength(1);
  });

  it("credits a customer who signed up through a link, by their email", async () => {
    const { workspaceId, click } = await seedProviderProgram(db, "paddle");
    await db.insert(signups).values({
      workspaceId,
      clickId: click.id,
      emailHash: signupEmailHash(workspaceId, "buyer@example.com"),
    });
    const data = paddleTransaction();
    await deliverProvider(db, {
      provider: "paddle",
      type: "transaction.completed",
      data,
      customerEmail: "buyer@example.com",
      history: [data],
    });
    const [referral] = await db.select().from(referrals);
    expect(referral?.source).toBe("signup");
    expect(await allCommissions(db)).toHaveLength(1);
  });

  it("takes back a partial refund once Paddle approves it", async () => {
    const { click } = await seedProviderProgram(db, "paddle");
    await paddle(
      "transaction.completed",
      paddleTransaction({ custom_data: { dop_referral: click.id } }),
    );
    await paddle(
      "adjustment.created",
      paddleAdjustment({ status: "pending_approval" }),
    );
    const commission = await onlyCommission();
    expect(await netOf(db, commission.id)).toBe(2000n);

    await paddle("adjustment.updated", paddleAdjustment());
    await paddle("adjustment.updated", paddleAdjustment());
    expect(await ledgerOf(db, commission.id)).toEqual([
      { kind: "earned", amount: 2000n },
      { kind: "refund", amount: -1000n },
    ]);
  });

  it("applies a refund that arrived before its payment", async () => {
    const { click } = await seedProviderProgram(db, "paddle");
    await paddle("adjustment.created", paddleAdjustment());
    await paddle(
      "transaction.completed",
      paddleTransaction({ custom_data: { dop_referral: click.id } }),
    );
    expect(await netOf(db, (await onlyCommission()).id)).toBe(1000n);
  });

  it("restores a chargeback Paddle wins back, whichever arrives first", async () => {
    const { click } = await seedProviderProgram(db, "paddle");
    const chargeback = paddleAdjustment({
      id: "adj_cb",
      action: "chargeback",
      totals: { total: "12000", currency_code: "EUR" },
    });
    const reversal = paddleAdjustment({
      id: "adj_rev",
      action: "chargeback_reverse",
      totals: { total: "12000", currency_code: "EUR" },
    });
    await paddle(
      "transaction.completed",
      paddleTransaction({ custom_data: { dop_referral: click.id } }),
    );
    await paddle("adjustment.created", reversal, "2026-11-02T00:00:00Z");
    await paddle("adjustment.created", chargeback, "2026-11-01T00:00:00Z");
    const commission = await onlyCommission();
    expect(await ledgerOf(db, commission.id)).toEqual([
      { kind: "earned", amount: 2000n },
      { kind: "dispute", amount: -2000n },
      { kind: "dispute_reinstated", amount: 2000n },
    ]);
  });

  it("never credits an event to a workspace that connected the account after it arrived", async () => {
    // Workspace A received a sale from seller_1, then switched to another
    // Paddle account; workspace B connects seller_1.
    const a = await seedProviderProgram(db, "paddle");
    const [event] = await db
      .insert(providerEvents)
      .values({
        provider: "paddle",
        providerEventId: "evt_before_move",
        providerAccountId: "seller_1",
        workspaceId: a.workspaceId,
        livemode: false,
        type: "transaction.completed",
        payload: {
          event_id: "evt_before_move",
          event_type: "transaction.completed",
          data: paddleTransaction({
            custom_data: { dop_referral: a.click.id },
          }),
        },
      })
      .returning();
    await db
      .update(providerConnections)
      .set({ accountId: "seller_other" })
      .where(eq(providerConnections.id, a.connection.id));
    // seedProgram gives every workspace the same Stripe account: free it.
    await db
      .delete(stripeConnections)
      .where(eq(stripeConnections.workspaceId, a.workspaceId));
    const b = await seedProviderProgram(db, "paddle");
    expect(b.connection.accountId).toBe("seller_1");

    await processStripeEvent(
      { db, logger: createLogger("worker", "silent"), hashIp },
      event?.id ?? "",
    );
    expect(await allCommissions(db)).toEqual([]);
    expect(await db.select().from(referrals)).toEqual([]);
  });

  it("credits nothing once the account is disconnected", async () => {
    const { click, connection } = await seedProviderProgram(db, "paddle");
    await db
      .update(providerConnections)
      .set({
        status: "revoked",
        revocationReason: "disconnected",
        apiKeyCiphertext: null,
        webhookSecretCiphertext: null,
      })
      .where(eq(providerConnections.id, connection.id));
    await paddle(
      "transaction.completed",
      paddleTransaction({ custom_data: { dop_referral: click.id } }),
    );
    expect(await db.select().from(referrals)).toEqual([]);
    expect(await db.select().from(ledgerEntries)).toEqual([]);
  });
});

const polar = (type: string, data: Record<string, unknown>) =>
  deliverProvider(db, { provider: "polar", type, data });

describe("Polar", () => {
  it("credits the checkout link's reference and earns on the order, tax out", async () => {
    const { click, affiliate } = await seedProviderProgram(db, "polar", {
      program: { commissionDuration: "lifetime" },
    });
    await polar(
      "order.paid",
      polarOrder({ metadata: { reference_id: click.id } }),
    );
    await polar(
      "order.paid",
      polarOrder({
        id: "order-2",
        metadata: {},
        billing_reason: "subscription_cycle",
      }),
    );
    const [referral] = await db.select().from(referrals);
    expect(referral).toMatchObject({
      provider: "polar",
      providerCustomerId: "customer-1",
      affiliateId: affiliate.id,
    });
    const earned = await allCommissions(db);
    expect(earned.map((c) => [c.providerPaymentId, c.amount])).toEqual([
      ["order-1", 1800n],
      ["order-2", 1800n],
    ]);
    expect(earned[0]).toMatchObject({ baseAmount: 9000n, saleCurrency: "USD" });
  });

  const refund = (overrides: Record<string, unknown> = {}) => ({
    id: "refund-1",
    status: "succeeded",
    order_id: "order-1",
    amount: 4500,
    tax_amount: 900,
    currency: "usd",
    dispute: null,
    ...overrides,
  });

  it("takes back succeeded refunds, and leaves a dispute's refund to the dispute", async () => {
    const { click } = await seedProviderProgram(db, "polar");
    await polar(
      "order.paid",
      polarOrder({ metadata: { dop_referral: click.id } }),
    );
    await polar("refund.created", refund({ status: "pending" }));
    await polar("refund.updated", refund());
    await polar(
      "refund.created",
      refund({ id: "refund-2", dispute: { id: "dispute-1" } }),
    );
    const commission = await onlyCommission();
    expect(await ledgerOf(db, commission.id)).toEqual([
      { kind: "earned", amount: 1800n },
      { kind: "refund", amount: -900n },
    ]);
  });

  it("takes back a lost dispute and restores a won one", async () => {
    const { click } = await seedProviderProgram(db, "polar");
    await polar(
      "order.paid",
      polarOrder({ metadata: { dop_referral: click.id } }),
    );
    const dispute = { ...refund({ id: "dispute-1" }), status: "lost" };
    await polar(POLAR_DISPUTE_EVENT, dispute);
    const commission = await onlyCommission();
    expect(await netOf(db, commission.id)).toBe(900n);
    await polar(POLAR_DISPUTE_EVENT, { ...dispute, status: "won" });
    expect(await netOf(db, commission.id)).toBe(1800n);
  });
});
