import { signupEmailHash } from "@dop/core";
import { createDb, providerEvents, referrals, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue, createJobRunner, jobs } from "@dop/queue";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import {
  deliverProvider,
  paddleTransaction,
  polarOrder,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import { invoice, refund } from "../test/stripe-objects.ts";
import { matchSignup, registerSignupMatch } from "./late-signup.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 4 });
const logger = createLogger("worker", "silent");
const boss = createJobQueue(db);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const email = "buyer@example.com";
const now = Math.floor(Date.now() / 1000);
const deps = {
  db,
  boss,
  hashIp,
  logger,
  paused: () => Promise.resolve(false),
  stripeFor: async () => historyStripe({ charges: [sale("1", now)] }),
};

async function signup(
  seeded: Awaited<ReturnType<typeof seedProgram>>,
  at = now + 20,
): Promise<{ signupId: string; livemode: boolean }> {
  const [row] = await db
    .insert(signups)
    .values({
      workspaceId: seeded.workspaceId,
      clickId: seeded.click.id,
      emailHash: signupEmailHash(seeded.workspaceId, email),
      createdAt: new Date(at * 1000),
    })
    .returning();
  if (!row) throw new Error("Missing signup");
  return { signupId: row.id, livemode: false };
}

async function payment(overrides = {}) {
  const event = await storeEvent(db, {
    type: "checkout.session.completed",
    object: {
      id: "cs_1",
      mode: "payment",
      payment_status: "paid",
      customer: "cus_1",
      payment_intent: "pi_1",
      customer_details: { email: email.toUpperCase() },
      currency: "usd",
      amount_total: 5880,
      created: now,
      invoice: null,
      ...overrides,
    },
  });
  await processStripeEvent(deps, event.id);
  return event.id;
}

it("credits a completed payment once when signup arrives twenty seconds later", async () => {
  const seeded = await seedProgram(db);
  const eventId = await payment();
  const job = await signup(seeded);
  expect(await processStripeEvent(deps, eventId)).toBe("already_processed");
  const [event] = await db
    .select()
    .from(providerEvents)
    .where(eq(providerEvents.id, eventId));
  expect(event).toMatchObject({
    unmatchedEmailHash: signupEmailHash(seeded.workspaceId, email),
  });
  await Promise.all([matchSignup(deps, job), matchSignup(deps, job)]);
  await matchSignup(deps, job);
  const commissions = await allCommissions(db);
  expect(commissions).toMatchObject([{ amount: 1176n, livemode: false }]);
  expect(await ledgerOf(db, commissions[0]?.id ?? "")).toEqual([
    { kind: "earned", amount: 1176n },
  ]);
  expect(await db.select().from(referrals)).toMatchObject([
    { source: "signup", clickId: seeded.click.id },
  ]);
  expect(
    await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.id, eventId)),
  ).toEqual([event]);
  expect(await boss.findJobs("usage-recount")).toHaveLength(1);
});

it("replays a partial refund and retries a failed history lookup", async () => {
  const seeded = await seedProgram(db);
  await payment();
  await deliver(db, "refund.created", refund({ amount: 2940 }));
  const job = await signup(seeded);
  await expect(
    matchSignup(
      {
        ...deps,
        stripeFor: () => Promise.reject(new Error("unavailable")),
      },
      job,
    ),
  ).rejects.toThrow("unavailable");
  expect(await db.select().from(referrals)).toEqual([]);
  await matchSignup(deps, job);
  await matchSignup(deps, job);
  const [commission] = await allCommissions(db);
  expect(await netOf(db, commission?.id ?? "")).toBe(588n);
});

it("checks invoice history and rejects a customer who paid before the click", async () => {
  const seeded = await seedProgram(db);
  await deliver(
    db,
    "invoice.paid",
    invoice({ created: now, status_transitions: { paid_at: now } }),
  );
  const job = await signup(seeded);
  await matchSignup(
    {
      ...deps,
      stripeFor: async () =>
        historyStripe({
          charges: [sale("prior", now - 86400), sale("1", now)],
        }),
    },
    job,
  );
  expect(await db.select().from(referrals)).toEqual([]);
  expect(await allCommissions(db)).toEqual([]);
});

it("credits an earlier invoice only in the signup's mode", async () => {
  const seeded = await seedProgram(db);
  await deliver(
    db,
    "invoice.paid",
    invoice({ created: now, status_transitions: { paid_at: now } }),
  );
  const job = await signup(seeded);
  await matchSignup({ ...deps }, { ...job, livemode: true });
  expect(await allCommissions(db)).toEqual([]);
  await matchSignup(deps, job);
  expect(await allCommissions(db)).toMatchObject([
    { amount: 980n, livemode: false },
  ]);
});

it("does not claim a guest checkout more than a day before signup", async () => {
  const seeded = await seedProgram(db, { clickedDaysAgo: 3 });
  await payment({ customer: null, created: now - 86401 });
  const job = await signup(seeded);
  await matchSignup(
    {
      ...deps,
      stripeFor: async () => historyStripe({ charges: [], customers: [] }),
    },
    job,
  );
  expect(await allCommissions(db)).toEqual([]);
});

it("preserves direct credit assigned before the signup job runs", async () => {
  const seeded = await seedProgram(db);
  await payment();
  await payment({
    id: "cs_2",
    payment_intent: "pi_2",
    client_reference_id: "ada",
    created: now + 5,
  });
  const job = await signup(seeded);
  const before = await allCommissions(db);
  await matchSignup(deps, job);
  expect(await db.select().from(referrals)).toMatchObject([
    { source: "checkout" },
  ]);
  expect(await allCommissions(db)).toEqual(before);
});

it.each(["paddle", "polar"] as const)(
  "rechecks an unmatched %s payment with the original email",
  async (provider) => {
    const seeded = await seedProviderProgram(db, provider);
    const data = provider === "paddle" ? paddleTransaction() : polarOrder();
    await deliverProvider(db, {
      provider,
      type: provider === "paddle" ? "transaction.completed" : "order.paid",
      data,
      customerEmail: email,
    });
    const job = await signup(seeded);
    const providerDeps = {
      ...deps,
      paddleEmail: async () => email,
      providerPayments: async () => [data],
    };
    await matchSignup(providerDeps, job);
    await matchSignup(providerDeps, job);
    expect(await allCommissions(db)).toMatchObject([
      { amount: provider === "paddle" ? 2000n : 1800n },
    ]);
  },
);

it("leaves a late browser claim from another connection in review", async () => {
  const seeded = await seedProgram(db);
  await payment();
  const job = await signup(seeded);
  await db
    .update(signups)
    .set({ otherConnection: true })
    .where(eq(signups.id, job.signupId));
  await matchSignup(deps, job);
  expect(await allCommissions(db)).toMatchObject([
    {
      review: "held",
      reviewReason: expect.stringContaining("different internet connection"),
    },
  ]);
});

it.each(["before", "after"])(
  "uses the same initial rate when signup is saved %s a payment",
  async (order) => {
    const seeded = await seedProgram(db, {
      program: {
        commissionDuration: "lifetime",
        commissionInitialBasisPoints: 5000,
        commissionInitialPayments: 1,
      },
    });
    if (order === "after") await payment();
    const job = await signup(seeded);
    if (order === "before") await payment();
    const runner = createJobRunner({ db, logger });
    const id = await boss.send(jobs.signupMatch.name, job);
    try {
      registerSignupMatch(runner, deps);
      await expect
        .poll(() => boss.getJobById(jobs.signupMatch.name, id ?? ""), {
          timeout: 10000,
        })
        .toMatchObject({ state: "completed" });
    } finally {
      await runner.stop();
    }
    expect(await allCommissions(db)).toMatchObject([{ amount: 2940n }]);
  },
);

it("waits while billing is paused and credits once after resume", async () => {
  const seeded = await seedProgram(db);
  await payment();
  const job = await signup(seeded);
  await expect(
    matchSignup({ ...deps, paused: () => Promise.resolve(true) }, job),
  ).rejects.toThrow("paused");
  expect(await db.select().from(referrals)).toEqual([]);
  await matchSignup(deps, job);
  expect(await allCommissions(db)).toMatchObject([{ amount: 1176n }]);
});
