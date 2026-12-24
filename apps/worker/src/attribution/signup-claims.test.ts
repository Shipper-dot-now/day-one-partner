import { signupEmailHash } from "@dop/core";
import { createDb, referrals, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, hashIp } from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import {
  deliverProvider,
  paddleTransaction,
  polarOrder,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import { invoice } from "../test/stripe-objects.ts";
import { signupCredit } from "./signup-credit.ts";

// An affiliate who knows a customer's email can click their own link and
// report it as a sign-up: only customers who are new since may earn them
// anything.

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const EMAIL = "buyer@example.com";
const HOUR = 3_600;
const DAY = 24 * HOUR;
const now = () => Math.floor(Date.now() / 1000);
const lifetime = { program: { commissionDuration: "lifetime" } } as const;

type Reporter = "browser" | "server";

/** A sign-up under the customer's email. */
async function claim(
  seeded: { workspaceId: string; click: { id: string } },
  reporter: Reporter = "browser",
) {
  await db.insert(signups).values({
    workspaceId: seeded.workspaceId,
    clickId: seeded.click.id,
    emailHash: signupEmailHash(seeded.workspaceId, EMAIL),
    ipHash: reporter === "browser" ? hashIp("203.0.113.9") : null,
  });
}

/** Processes a Stripe event, with what Stripe says the customer has paid. */
async function send(
  event: { type: string; object: Record<string, unknown> },
  history: Omit<Parameters<typeof historyStripe>[0], "onRequest">,
) {
  const row = await storeEvent(db, event);
  await processStripeEvent(
    { db, logger, hashIp, stripeFor: async () => historyStripe(history) },
    row.id,
  );
}

const renewal = (id: string, at: number) => ({
  type: "invoice.paid",
  object: invoice({ id, created: at, status_transitions: { paid_at: at } }),
});

const reviews = async () =>
  (await allCommissions(db)).map((row) => [row.review, row.reviewReason]);

describe("a sign-up claiming a company's existing customer", () => {
  it.each(["browser", "server"] as const)(
    "earns nothing on their renewals when a %s reported it",
    async (reporter) => {
      await claim(await seedProgram(db, lifetime), reporter);
      const at = now();
      const old = sale("old", at - 90 * DAY);
      await send(renewal("in_2", at), { charges: [old, sale("new", at)] });
      await send(renewal("in_3", at + 60), { charges: [old, sale("new", at)] });
      expect(await db.select().from(referrals)).toEqual([]);
      expect(await allCommissions(db)).toEqual([]);
    },
  );

  it("earns nothing when they paid before as another Stripe customer", async () => {
    await claim(await seedProgram(db, lifetime));
    const at = now();
    await send(renewal("in_2", at), {
      charges: [
        sale("old", at - 90 * DAY, { customer: "cus_0" }),
        sale("new", at),
      ],
      customers: ["cus_1", "cus_0"],
    });
    expect(await allCommissions(db)).toEqual([]);
  });

  it("earns nothing when they first paid after the click, days before the sign-up", async () => {
    const seeded = await seedProgram(db, {
      ...lifetime,
      clickedDaysAgo: 20,
    });
    await claim(seeded);
    const at = now();
    await send(renewal("in_2", at), {
      charges: [sale("first", at - 10 * DAY), sale("new", at)],
    });
    expect(await allCommissions(db)).toEqual([]);
  });

  it.each(["paddle", "polar"] as const)("earns nothing on %s", async (name) => {
    await claim(await seedProviderProgram(db, name, lifetime));
    const payment = (id: string, paidAt: Date) =>
      name === "paddle"
        ? paddleTransaction({ id, paidAt })
        : polarOrder({ id, created_at: paidAt.toISOString() });
    const data = payment("pay_2", new Date());
    await deliverProvider(db, {
      provider: name,
      type: name === "paddle" ? "transaction.completed" : "order.paid",
      data,
      customerEmail: EMAIL,
      history: [payment("pay_1", new Date((now() - 40 * DAY) * 1000)), data],
    });
    expect(await db.select().from(referrals)).toEqual([]);
    expect(await allCommissions(db)).toEqual([]);
  });

  it("waits for the history when the sign-up arrives mid-way", async () => {
    const seeded = await seedProgram(db);
    await claim(seeded);
    await expect(
      signupCredit(db, {
        workspaceId: seeded.workspaceId,
        email: EMAIL,
        at: new Date(),
        firstPayment: "not_asked",
      }),
    ).rejects.toThrow("payment history");
  });
});

describe("a sign-up by a new customer", () => {
  it("earns without review on their first payment and the next", async () => {
    await claim(await seedProgram(db, lifetime));
    const at = now() + 1;
    const first = sale("first", at);
    await send(renewal("in_1", at), { charges: [first] });
    await send(renewal("in_2", at + 30 * DAY), {
      charges: [first, sale("second", at + 30 * DAY)],
    });
    expect(await reviews()).toEqual([
      ["clear", null],
      ["clear", null],
    ]);
  });

  it.each([
    ["browser", ["held", expect.stringContaining("already paid")]],
    ["server", ["clear", null]],
  ] as const)(
    "who paid hours before a %s reported it is %j",
    async (reporter, expected) => {
      const seeded = await seedProgram(db, { ...lifetime, clickedDaysAgo: 1 });
      await claim(seeded, reporter);
      const at = now();
      const first = sale("first", at - 5 * HOUR);
      await send(renewal("in_1", at - 5 * HOUR), { charges: [first] });
      await send(renewal("in_2", at + 30 * DAY), { charges: [first] });
      expect(await reviews()).toEqual([expected, expected]);
    },
  );

  it.each([
    ["browser", ["held", expect.stringContaining("as a guest")]],
    ["server", ["clear", null]],
  ] as const)(
    "who paid as a guest, reported by a %s, is %j",
    async (reporter, expected) => {
      await claim(await seedProgram(db, lifetime), reporter);
      const session = {
        id: "cs_1",
        mode: "payment",
        payment_status: "paid",
        customer: null,
        payment_intent: "pi_1",
        invoice: null,
        customer_details: { email: EMAIL },
        currency: "usd",
        amount_total: 5_000,
        created: now(),
      };
      await send(
        { type: "checkout.session.completed", object: session },
        { charges: [], customers: [] },
      );
      expect(await reviews()).toEqual([expected]);
    },
  );
});

it.each([
  { captured: false, amount_captured: 0 },
  { captured: true, amount_captured: 0 },
  { captured: false, amount_captured: 100 },
])(
  "ignores an earlier card check without collected funds %#",
  async (check) => {
    await claim(await seedProgram(db, lifetime));
    const at = now() + 1;
    await send(renewal("in_first", at), {
      charges: [
        sale("check", at - 7 * DAY, { amount: 100, ...check }),
        sale("paid", at),
      ],
    });
    expect(await allCommissions(db)).toMatchObject([
      { amount: 980n, review: "clear" },
    ]);
  },
);

it("counts a positive partial capture even if it was later refunded", async () => {
  await claim(await seedProgram(db, lifetime));
  const at = now() + 1;
  await send(renewal("in_first", at), {
    charges: [
      sale("check", at - 7 * DAY, { amount_captured: 1, refunded: true }),
      sale("paid", at),
    ],
  });
  expect(await allCommissions(db)).toEqual([]);
});

it("dates a signup customer's manual payment by capture after the click", async () => {
  await claim(await seedProgram(db, lifetime));
  const at = now() + 1;
  const card = sale("manual", at - 7 * DAY, {
    payment_intent: { id: "pi_manual", capture_method: "manual" },
  });
  await send(renewal("in_first", at), {
    charges: [card],
    captures: [{ created: at, data: { object: card } }],
  });
  expect(await allCommissions(db)).toMatchObject([
    { amount: 980n, review: "clear" },
  ]);
});

it.each([
  { livemode: true },
  { customer: "cus_wrong" },
  { amount_captured: undefined },
])(
  "leaves signup undecided when collected history cannot be verified %#",
  async (invalid) => {
    await claim(await seedProgram(db, lifetime));
    const at = now() + 1;
    await expect(
      send(renewal("in_retry", at), {
        charges: [sale("prior", at - 9 * DAY, invalid), sale("purchase", at)],
      }),
    ).rejects.toThrow();
    expect(await db.select().from(referrals)).toEqual([]);
    expect(await allCommissions(db)).toEqual([]);
  },
);

it.each([23, 25])(
  "checks a late guest webhook paid %i hours before signup",
  async (hours) => {
    await claim(await seedProgram(db, { clickedDaysAgo: 2 }));
    await send(
      {
        type: "checkout.session.completed",
        object: {
          id: "cs_guest",
          mode: "payment",
          payment_status: "paid",
          customer: null,
          payment_intent: "pi_guest",
          invoice: null,
          customer_details: { email: EMAIL },
          currency: "usd",
          amount_total: 7895,
          created: now() - hours * HOUR,
        },
      },
      { charges: [], customers: [] },
    );
    if (hours === 23) {
      expect(await allCommissions(db)).toMatchObject([
        { amount: 1579n, review: "held" },
      ]);
    } else {
      expect(await db.select().from(referrals)).toEqual([]);
      expect(await allCommissions(db)).toEqual([]);
    }
  },
);
