import {
  createDb,
  queueJobs,
  webhookDeliveries,
  webhookEndpoints,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { jobs } from "@dop/queue";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { earnCommission } from "../commissions/earn.ts";
import { allCommissions, deliver, hashIp } from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
import {
  dispute,
  invoice,
  invoicePayment,
  refund,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 10 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** A referred customer, and endpoints wanting different events. */
async function subscribed() {
  const seeded = await seedProgram(db);
  const endpoint = async (eventTypes: string[], enabled = true) => {
    const [row] = await db
      .insert(webhookEndpoints)
      .values({
        workspaceId: seeded.workspaceId,
        url: "https://hooks.example.com",
        eventTypes,
        enabled,
        secretCiphertext: "v1.x.x.x",
      })
      .returning({ id: webhookEndpoints.id });
    if (!row) throw new Error("no endpoint");
    return row.id;
  };
  const endpoints = {
    all: await endpoint([]),
    created: await endpoint(["commission.created"]),
    payouts: await endpoint(["payout.paid"]),
    disabled: await endpoint([], false),
  };
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(seeded.click.id),
  );
  return { ...seeded, endpoints };
}

const deliveries = () =>
  db
    .select()
    .from(webhookDeliveries)
    .orderBy(asc(webhookDeliveries.createdAt), asc(webhookDeliveries.id));

describe("webhook events from the worker", () => {
  it("sends commission.created when a commission is earned, to the endpoints that want it", async () => {
    const { endpoints, affiliate, program, workspaceId } = await subscribed();
    await deliver(db, "invoice.paid", invoice());
    const [commission] = await allCommissions(db);

    const sent = await deliveries();
    expect(sent.map((d) => [d.endpointId, d.eventType]).sort()).toEqual(
      [
        [endpoints.all, "commission.created"],
        [endpoints.created, "commission.created"],
      ].sort(),
    );
    expect(sent[0]?.payload).toEqual({
      id: sent[0]?.id,
      type: "commission.created",
      createdAt: expect.any(String),
      workspaceId,
      livemode: false,
      data: {
        id: commission?.id,
        programId: program.id,
        affiliate: {
          id: affiliate.id,
          name: expect.any(String),
          email: expect.any(String),
        },
        provider: "stripe",
        stripeCustomerId: "cus_1",
        stripeInvoiceId: "in_1",
        stripePaymentIntentId: null,
        providerCustomerId: null,
        providerPaymentId: null,
        sale: { amount: "5880", currency: "USD" },
        earned: { amount: "980", currency: "USD" },
        net: { amount: "980", currency: "USD" },
        status: "due",
        reviewReason: null,
        paidAt: commission?.paidAt.toISOString(),
        dueAt: commission?.dueAt.toISOString(),
      },
    });
    const queued = await db
      .select()
      .from(queueJobs)
      .where(eq(queueJobs.name, jobs.webhookDelivery.name));
    // Sorted by id: Array#sort can't order the objects themselves.
    const byId = (a: { deliveryId: string }, b: { deliveryId: string }) =>
      a.deliveryId.localeCompare(b.deliveryId);
    expect(
      queued.map((job) => job.data as { deliveryId: string }).sort(byId),
    ).toEqual(sent.map((d) => ({ deliveryId: d.id })).sort(byId));
  });

  it("sends commission.updated when a refund takes part of it back", async () => {
    const { endpoints } = await subscribed();
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "invoice_payment.paid", invoicePayment());
    await deliver(db, "refund.created", refund({ id: "re_1", amount: 2_940 }));
    // Stripe repeating the refund changes nothing, so sends nothing.
    await deliver(db, "refund.created", refund({ id: "re_1", amount: 2_940 }));

    const updates = (await deliveries()).filter(
      (d) => d.eventType === "commission.updated",
    );
    expect(updates.map((d) => d.endpointId)).toEqual([endpoints.all]);
    expect(updates[0]?.payload).toMatchObject({
      data: {
        net: { amount: "490", currency: "USD" },
        status: "due",
        change: "refunded",
      },
    });
  });

  it("says why each Stripe change updated the commission", async () => {
    const { endpoints } = await subscribed();
    await deliver(db, "invoice.paid", invoice());
    await deliver(db, "invoice_payment.paid", invoicePayment());
    await deliver(db, "refund.created", refund({ id: "re_1", amount: 980 }));
    await deliver(
      db,
      "refund.failed",
      refund({ id: "re_1", amount: 980, status: "failed" }),
    );
    await deliver(db, "charge.dispute.funds_withdrawn", dispute());
    await deliver(db, "charge.dispute.funds_reinstated", dispute());

    const changes = (await deliveries())
      .filter(
        (d) =>
          d.eventType === "commission.updated" &&
          d.endpointId === endpoints.all,
      )
      .map((d) => (d.payload as { data: { change: string } }).data.change);
    expect(changes).toEqual([
      "refunded",
      "refund_reversed",
      "disputed",
      "dispute_reinstated",
    ]);
  });

  it("sends nothing when the change is rolled back", async () => {
    const { workspaceId } = await subscribed();
    const rolledBack = new Error("rolled back");
    await expect(
      db.transaction(async (tx) => {
        const outcome = await earnCommission(tx, {
          workspaceId,
          livemode: false,
          providerEventId: null,
          hashIp,
          payment: {
            invoiceId: "in_rollback",
            paymentIntentId: null,
            customerId: "cus_1",
            customerEmail: null,
            currency: "USD",
            paid: 5_880n,
            total: 5_880n,
            totalExcludingTax: 4_900n,
            paidAt: new Date(),
          },
        });
        expect(outcome).toBe("earned");
        expect(await tx.select().from(webhookDeliveries)).toHaveLength(2);
        throw rolledBack;
      }),
    ).rejects.toBe(rolledBack);
    expect(await deliveries()).toEqual([]);
    expect(
      await db
        .select()
        .from(queueJobs)
        .where(eq(queueJobs.name, jobs.webhookDelivery.name)),
    ).toEqual([]);
  });
});
