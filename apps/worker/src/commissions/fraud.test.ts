import { affiliates, createDb, payoutProfiles, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { allCommissions, deliver } from "../test/commission-harness.ts";
import { seedProgram } from "../test/fixtures.ts";
import {
  chargebeeCharge,
  invoice,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";
import { SHARED_CARD } from "./shared-cards.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 10 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** A program whose customer cus_1 was referred through the seeded click. */
async function referredCustomer(
  options: Parameters<typeof seedProgram>[1] = {},
) {
  const seeded = await seedProgram(db, options);
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(seeded.click.id),
  );
  return seeded;
}

/** A second customer, cus_2, referred through the same click. */
const secondCustomer = (clickId: string) =>
  deliver(db, "checkout.session.completed", {
    ...subscriptionCheckout(clickId),
    id: "cs_2",
    customer: "cus_2",
    invoice: "in_2",
  });

/** A charge on an invoice, paid with a card Stripe fingerprints. */
const cardCharge = (customer: string, invoiceId: string, fingerprint: string) =>
  deliver(
    db,
    "charge.succeeded",
    chargebeeCharge({
      id: `ch_${customer}`,
      customer,
      invoice: invoiceId,
      payment_intent: `pi_${customer}`,
      payment_method_details: { card: { fingerprint } },
    }),
  );

const reviews = async () =>
  (await allCommissions(db)).map((c) => [c.review, c.reviewReason]);

describe("the review limit", () => {
  it("holds a commission above the program's limit", async () => {
    await referredCustomer({
      program: { reviewAboveAmount: 500n, reviewAboveCurrency: "USD" },
    });
    await deliver(db, "invoice.paid", invoice());
    expect(await reviews()).toEqual([
      [
        "held",
        "It's above the program's $5.00 limit for approving commissions on their own.",
      ],
    ]);
  });

  it("leaves a commission within it, or in another currency", async () => {
    await referredCustomer({
      program: { reviewAboveAmount: 500n, reviewAboveCurrency: "EUR" },
    });
    await deliver(db, "invoice.paid", invoice());
    expect(await reviews()).toEqual([["clear", null]]);
  });
});

describe("a disposable email address", () => {
  it("holds a commission from a customer on a throwaway address", async () => {
    await referredCustomer();
    await deliver(
      db,
      "invoice.paid",
      invoice({ customer_email: "someone@mailinator.com" }),
    );
    expect((await reviews())[0]?.[1]).toContain("disposable email address");
  });
});

describe("two affiliate accounts paid to one account", () => {
  it("holds the commission and names the other affiliate", async () => {
    const { userId, workspaceId, program } = await referredCustomer();
    const twin = crypto.randomUUID();
    await db.insert(user).values({
      id: twin,
      name: "Ada Again",
      email: "ada.again@x.test",
      emailVerified: true,
    });
    await db
      .insert(affiliates)
      .values({ workspaceId, programId: program.id, userId: twin });
    await db.insert(payoutProfiles).values([
      { userId, method: "paypal", email: "ada@pay.test", accountName: "Ada" },
      {
        userId: twin,
        method: "paypal",
        email: "ADA@pay.test",
        accountName: "Ada L",
      },
    ]);
    await deliver(db, "invoice.paid", invoice());
    expect((await reviews())[0]?.[1]).toContain("Ada Again");
  });

  it("leaves affiliates paid to different accounts", async () => {
    const { userId } = await referredCustomer();
    await db.insert(payoutProfiles).values({
      userId,
      method: "paypal",
      email: "ada@pay.test",
      accountName: "Ada",
    });
    await deliver(db, "invoice.paid", invoice());
    expect(await reviews()).toEqual([["clear", null]]);
  });
});

describe("one card for several customers of an affiliate", () => {
  it("holds a commission when the card is known first", async () => {
    const { click } = await referredCustomer();
    await secondCustomer(click.id);
    await cardCharge("cus_1", "in_1", "fp_same");
    await cardCharge("cus_2", "in_2", "fp_same");
    await deliver(
      db,
      "invoice.paid",
      invoice({ id: "in_2", customer: "cus_2" }),
    );
    expect(await reviews()).toEqual([["held", SHARED_CARD]]);
  });

  it("holds commissions still in their hold period when the card comes later", async () => {
    const { click } = await referredCustomer({ program: { holdDays: 365 } });
    await secondCustomer(click.id);
    await deliver(db, "invoice.paid", invoice());
    await deliver(
      db,
      "invoice.paid",
      invoice({ id: "in_2", customer: "cus_2" }),
    );
    expect(await reviews()).toEqual([
      ["clear", null],
      ["clear", null],
    ]);
    await cardCharge("cus_1", "in_1", "fp_same");
    await cardCharge("cus_2", "in_2", "fp_same");
    expect(await reviews()).toEqual([
      ["held", SHARED_CARD],
      ["held", SHARED_CARD],
    ]);
  });

  it("leaves customers on different cards", async () => {
    const { click } = await referredCustomer({ program: { holdDays: 365 } });
    await secondCustomer(click.id);
    await cardCharge("cus_1", "in_1", "fp_one");
    await cardCharge("cus_2", "in_2", "fp_two");
    await deliver(db, "invoice.paid", invoice());
    expect(await reviews()).toEqual([["clear", null]]);
  });
});
