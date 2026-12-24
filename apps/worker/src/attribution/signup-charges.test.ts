import { signupEmailHash } from "@dop/core";
import { createDb, providerEvents, referrals, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, deliver, hashIp } from "../test/commission-harness.ts";
import { addBea, seedProgram, storeEvent } from "../test/fixtures.ts";
import {
  chargebeeCharge,
  invoice,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const now = Math.floor(Date.now() / 1000);

async function signupCustomer() {
  const seed = await seedProgram(db, { clickedDaysAgo: 1 });
  const bea = await addBea(db, seed);
  const { workspaceId, click } = seed;
  const email = "buyer@example.com";
  await db.insert(signups).values({
    workspaceId,
    clickId: click.id,
    emailHash: signupEmailHash(workspaceId, email),
    createdAt: new Date((now - 60) * 1000),
  });
  const customer = { id: "cus_1", email, created: now - 5, metadata: {} };
  await deliver(db, "customer.created", customer);
  return { workspaceId, ada: seed.affiliate.id, bea: bea.id };
}

async function process(id: string, fromCheckout = false) {
  const stripe = fakeStripe(({ path }) => ({
    status: 200,
    body: stripeList(
      fromCheckout && path === "/v1/checkout/sessions" ? [{ id: "cs_1" }] : [],
    ),
  }))("rk_test_local");
  const logger = createLogger("worker", "silent");
  expect(
    await processStripeEvent(
      {
        db,
        logger,
        hashIp,
        stripeFor: () => Promise.resolve(stripe),
      },
      id,
    ),
  ).toBe("processed");
}

it.each(["charge.succeeded", "charge.captured"])(
  "dates a rounded %s before deciding the first signup purchase",
  async (type) => {
    const earlier = type === "charge.succeeded";
    const { ada, bea } = await signupCustomer();
    const tiny = chargebeeCharge({
      amount_captured: 2,
      amount: 2,
      created: now - 1,
    });
    const row = await storeEvent(db, {
      type,
      object: tiny,
      created: earlier ? now - 1 : now + 1,
    });
    await process(row.id);
    expect(await allCommissions(db)).toHaveLength(0);
    const session = { ...subscriptionCheckout("bea"), created: now };
    await process(
      (
        await storeEvent(db, {
          type: "checkout.session.completed",
          object: session,
        })
      ).id,
    );
    const [credit] = await db.select().from(referrals);
    const affiliateId = earlier ? ada : bea;
    expect(credit?.affiliateId).toBe(affiliateId);
    const bill = invoice({ status_transitions: { paid_at: now } });
    await deliver(db, "invoice.paid", bill);
    expect(await allCommissions(db)).toMatchObject([
      { affiliateId, amount: 980n },
    ]);
  },
);

it.each(["standalone", "checkout"])(
  "checks a legacy %s charge before replacing signup credit",
  async (origin) => {
    const { workspaceId, ada, bea } = await signupCustomer();
    const fromCheckout = origin === "checkout";
    const payment_intent = fromCheckout ? "pi_new" : "pi_old";
    const row = await storeEvent(db, {
      type: "charge.succeeded",
      object: chargebeeCharge({ created: now - 1, payment_intent }),
    });
    // The processed event predates the storage of explicit exclusions.
    await db
      .update(providerEvents)
      .set({ workspaceId, processedAt: new Date() })
      .where(eq(providerEvents.id, row.id));
    const session = await storeEvent(db, {
      type: "checkout.session.completed",
      object: {
        ...subscriptionCheckout("bea"),
        created: now,
        mode: "payment",
        invoice: null,
        payment_intent: "pi_new",
      },
    });
    await process(session.id, fromCheckout);
    expect(await allCommissions(db)).toMatchObject([
      {
        affiliateId: fromCheckout ? bea : ada,
        stripePaymentIntentId: "pi_new",
        amount: 1176n,
      },
    ]);
  },
);
