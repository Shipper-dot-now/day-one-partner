import { createDb, ledgerEntries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import {
  dispute,
  invoice,
  invoicePayment,
  refund,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 10 });
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** A referred customer's paid invoice (in_1, paid by pi_1): 980 earned. */
async function earned() {
  const { click } = await seedProgram(db);
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(click.id),
  );
  await deliver(db, "invoice.paid", invoice());
  await deliver(db, "invoice_payment.paid", invoicePayment());
  const [commission] = await allCommissions(db);
  if (!commission) throw new Error("nothing earned");
  return commission;
}

describe("refunds", () => {
  it("reverses partial refunds in proportion, and everything after a full refund", async () => {
    const commission = await earned();
    await deliver(db, "refund.created", refund({ id: "re_1", amount: 2_940 }));
    expect(await netOf(db, commission.id)).toBe(490n);

    await deliver(db, "refund.created", refund({ id: "re_2", amount: 2_940 }));
    expect(await netOf(db, commission.id)).toBe(0n);
    expect(await ledgerOf(db, commission.id)).toEqual([
      { kind: "earned", amount: 980n },
      { kind: "refund", amount: -490n },
      { kind: "refund", amount: -490n },
    ]);
  });

  it("handles each refund once, whichever events report it", async () => {
    const commission = await earned();
    await deliver(db, "refund.created", refund());
    await deliver(db, "refund.updated", refund());
    expect(await ledgerOf(db, commission.id)).toHaveLength(2);
  });

  it("puts the commission back when a refund fails", async () => {
    const commission = await earned();
    await deliver(db, "refund.created", refund({ status: "pending" }));
    await deliver(db, "refund.failed", refund({ status: "failed" }));
    expect(await netOf(db, commission.id)).toBe(980n);
    expect((await ledgerOf(db, commission.id)).map((e) => e.kind)).toEqual([
      "earned",
      "refund",
      "refund_reversed",
    ]);
  });

  it("finds the invoice through older API versions' payment field too", async () => {
    const { click } = await seedProgram(db);
    await deliver(
      db,
      "checkout.session.completed",
      subscriptionCheckout(click.id),
    );
    await deliver(db, "invoice.paid", invoice({ payment_intent: "pi_old" }));
    await deliver(db, "refund.created", refund({ payment_intent: "pi_old" }));
    const [commission] = await allCommissions(db);
    expect(await netOf(db, commission?.id ?? "")).toBe(0n);
  });

  it("reverses one-off payments by their payment", async () => {
    const { click } = await seedProgram(db);
    await deliver(db, "checkout.session.completed", {
      ...subscriptionCheckout(click.id),
      mode: "payment",
      invoice: null,
      customer: null,
      payment_intent: "pi_9",
      amount_total: 10_000,
    });
    await deliver(
      db,
      "refund.created",
      refund({ payment_intent: "pi_9", amount: 5_000 }),
    );
    const [commission] = await allCommissions(db);
    expect(await netOf(db, commission?.id ?? "")).toBe(1_000n);
  });

  it("ignores refunds of payments nobody earned on", async () => {
    await earned();
    await deliver(db, "refund.created", refund({ payment_intent: "pi_other" }));
    expect(await db.select().from(ledgerEntries)).toHaveLength(1);
  });
});

describe("events in any order", () => {
  const story = (clickId: string) => [
    {
      type: "checkout.session.completed",
      object: subscriptionCheckout(clickId),
    },
    { type: "invoice.paid", object: invoice() },
    { type: "invoice_payment.paid", object: invoicePayment() },
    { type: "refund.created", object: refund({ amount: 2_940 }) },
  ];

  it("ends with the same balance when events arrive backwards", async () => {
    const { click } = await seedProgram(db);
    for (const { type, object } of story(click.id).reverse()) {
      await deliver(db, type, object);
    }
    const [commission] = await allCommissions(db);
    expect(await netOf(db, commission?.id ?? "")).toBe(490n);
  });

  it("ends with the same balance when they're processed all at once", async () => {
    const { click } = await seedProgram(db);
    const stored = [];
    for (const step of story(click.id)) stored.push(await storeEvent(db, step));
    await Promise.all(
      stored.map((event) =>
        processStripeEvent({ db, logger, hashIp }, event.id),
      ),
    );
    // Whatever order they ran in, a final pass of any of them settles it.
    const [commission] = await allCommissions(db);
    expect(await netOf(db, commission?.id ?? "")).toBe(490n);
  });
});

describe("disputes", () => {
  it("takes the commission back while disputed, and returns it if won", async () => {
    const commission = await earned();
    await deliver(db, "charge.dispute.funds_withdrawn", dispute());
    expect(await netOf(db, commission.id)).toBe(0n);

    await deliver(
      db,
      "charge.dispute.funds_reinstated",
      dispute({ status: "won" }),
    );
    await deliver(db, "charge.dispute.closed", dispute({ status: "won" }));
    expect(await netOf(db, commission.id)).toBe(980n);
    expect(await ledgerOf(db, commission.id)).toHaveLength(3);
  });

  it("reverses a lost dispute even if the withdrawal event never came", async () => {
    const commission = await earned();
    await deliver(db, "charge.dispute.closed", dispute({ status: "lost" }));
    await deliver(db, "charge.dispute.closed", dispute({ status: "lost" }));
    expect(await netOf(db, commission.id)).toBe(0n);
  });
});

describe("the ledger", () => {
  it("can't be edited or deleted, only added to", async () => {
    const commission = await earned();
    await expect(
      db
        .update(ledgerEntries)
        .set({ amount: 1n })
        .where(eq(ledgerEntries.commissionId, commission.id)),
    ).rejects.toThrow();
    await expect(
      db
        .delete(ledgerEntries)
        .where(eq(ledgerEntries.commissionId, commission.id)),
    ).rejects.toThrow();
    expect(await netOf(db, commission.id)).toBe(980n);
  });
});
