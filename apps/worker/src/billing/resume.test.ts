import { createDb, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it, vi } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, hashIp } from "../test/commission-harness.ts";
import { ACCOUNT, seedProgram, storeEvent } from "../test/fixtures.ts";
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import {
  chargebeeCharge,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";
import { resumeHeldEvents } from "./resume.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const logger = createLogger("worker", "silent");
const paused = async () => false;
const now = new Date("2026-12-01");
const deps = { db, logger, hashIp };

it("retries an unverifiable guest separately and earns once for a held card purchase", async () => {
  const { click, workspaceId } = await seedProgram(db, {
    program: {
      commissionDuration: "lifetime",
      commissionInitialBasisPoints: 5000,
      commissionInitialPayments: 1,
    },
  });
  const at = Math.floor(Date.now() / 1000);
  const hold = async (id: string, customer: string | null) => {
    const event = await storeEvent(db, {
      type: "checkout.session.completed",
      object: {
        ...subscriptionCheckout(click.id),
        id,
        created: at,
        customer,
        mode: "payment",
        invoice: null,
        payment_intent: `pi_${id}`,
      },
    });
    expect(
      await processStripeEvent({ ...deps, paused: async () => true }, event.id),
    ).toBe("held");
    return event.id;
  };
  const guest = await hold("guest", null);
  const card = await hold("card", "cus_1");
  const stripeFor = async () => historyStripe({ charges: [sale("card", at)] });
  const process = vi.fn((id: string) =>
    processStripeEvent({ ...deps, paused, stripeFor }, id),
  );
  const collectFees = vi.fn(async () => undefined);
  for (let n = 0; n < 3; n++) {
    expect(
      await resumeHeldEvents(
        { db, paused, process, collectFees },
        { now, workspaceId },
      ),
    ).toEqual({ resumed: 0 });
  }
  expect(process.mock.calls.map(([id]) => id)).toEqual([
    guest,
    card,
    guest,
    guest,
  ]);
  expect(collectFees).toHaveBeenCalledTimes(1);
  expect(await allCommissions(db)).toMatchObject([
    { stripePaymentIntentId: "pi_card", amount: 2940n },
  ]);
  expect(
    await db.select().from(providerEvents).where(eq(providerEvents.id, guest)),
  ).toMatchObject([
    {
      processedAt: null,
      lastError: expect.stringContaining("verified customer"),
    },
  ]);
});

async function held(customers: string[]) {
  const { workspaceId } = await seedProgram(db);
  const rows = await db
    .insert(providerEvents)
    .values(
      customers.map((customer, i) => ({
        type: "customer.updated",
        provider: "stripe" as const,
        providerAccountId: ACCOUNT,
        providerEventId: `evt_${i}`,
        livemode: false,
        receivedAt: new Date(Date.UTC(2026, i === 0 ? 0 : 4, 1, 0, 0, i)),
        heldAt: now,
        payload: { data: { object: { id: customer, metadata: {} } } },
      })),
    )
    .returning();
  return { workspaceId, ids: rows.map((entry) => entry.id) };
}

it("preserves customer order and retries the earliest unfinished billing month after a fee failure", async () => {
  const { workspaceId, ids } = await held(["a", "b", "b", "c"]);
  const calls: string[] = [];
  let blocked = true;
  const process = (id: string) => {
    calls.push(id);
    if (blocked && id === ids[1])
      return Promise.reject(new Error("unverified"));
    return processStripeEvent(deps, id);
  };
  const collectFees = vi
    .fn()
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValue(undefined);
  const run = () =>
    resumeHeldEvents(
      { db, paused, process, collectFees },
      { now, workspaceId },
    );
  expect(await run()).toEqual({ resumed: 0 });
  expect(calls).toEqual([ids[0], ids[1], ids[3]]);
  blocked = false;
  expect(await run()).toEqual({ resumed: 1 });
  expect(await run()).toEqual({ resumed: 0 });
  expect(calls).toEqual([ids[0], ids[1], ids[3], ids[1], ids[2]]);
  expect(collectFees.mock.calls.slice(0, 2)).toEqual([
    [workspaceId, "2026-01"],
    [workspaceId, "2026-01"],
  ]);
  expect(await run()).toEqual({ resumed: 0 });
  expect(collectFees).toHaveBeenCalledTimes(2);
});

it("rotates a full batch of failures so the next customer gets a turn", async () => {
  const { workspaceId, ids } = await held(
    Array.from({ length: 201 }, (_, i) => `cus_${i}`),
  );
  const process = vi.fn((id: string) => {
    if (id === ids[200]) return processStripeEvent(deps, id);
    return Promise.reject(new Error("unavailable"));
  });
  const collectFees = async () => undefined;
  const run = () =>
    resumeHeldEvents(
      { db, paused, process, collectFees },
      { now, workspaceId },
    );
  await run();
  await run();
  expect(process).toHaveBeenCalledWith(ids[200]);
  expect(process.mock.calls.length).toBeLessThanOrEqual(400);
});

it("retries a reported fee failure without replaying sales or reopening historical holds", async () => {
  const { workspaceId, ids } = await held(["historical", "current"]);
  await db
    .update(providerEvents)
    .set({ processedAt: now, workspaceId })
    .where(eq(providerEvents.id, ids[0] ?? ""));
  const process = vi.fn((id: string) => processStripeEvent(deps, id));
  const collectFees = vi
    .fn()
    .mockResolvedValueOnce({ failed: 1 })
    .mockResolvedValue({ failed: 0 });
  const run = () =>
    resumeHeldEvents(
      { db, paused, process, collectFees },
      { now, workspaceId },
    );
  expect(await run()).toEqual({ resumed: 0 });
  expect(await run()).toEqual({ resumed: 1 });
  expect(await run()).toEqual({ resumed: 0 });
  expect(process.mock.calls).toEqual([[ids[1]]]);
  expect(collectFees.mock.calls).toEqual([
    [workspaceId, "2026-05"],
    [workspaceId, "2026-05"],
  ]);
});

it.each([
  ["charge.succeeded", "2026-03"],
  ["charge.captured", "2026-04"],
])("checks the original billing month of a late %s", async (type, month) => {
  const { workspaceId } = await seedProgram(db);
  await db.insert(providerEvents).values({
    type,
    provider: "stripe",
    providerAccountId: ACCOUNT,
    providerEventId: "evt_charge",
    livemode: false,
    workspaceId,
    heldAt: now,
    processedAt: now,
    resumeAttemptedAt: now,
    receivedAt: new Date("2026-05-01"),
    payload: {
      created: Date.parse("2026-04-30") / 1000,
      data: {
        object: chargebeeCharge({ created: Date.parse("2026-03-31") / 1000 }),
      },
    },
  });
  const collectFees = vi.fn(async () => undefined);
  expect(
    await resumeHeldEvents(
      { db, paused, process: vi.fn(), collectFees },
      { now, workspaceId },
    ),
  ).toEqual({ resumed: 1 });
  expect(collectFees).toHaveBeenCalledWith(workspaceId, month);
});

it("keeps the first month until the next batch has had a chance to process refunds", async () => {
  const { workspaceId, ids } = await held(
    Array.from({ length: 201 }, (_, i) => `cus_${i}`),
  );
  const last = ids[200] ?? "";
  await db
    .update(providerEvents)
    .set({
      type: "refund.created",
      payload: {
        data: { object: { id: "re_last", payment_intent: "pi_last" } },
      },
    })
    .where(eq(providerEvents.id, last));
  const process = async (id: string) => {
    await db
      .update(providerEvents)
      .set({
        workspaceId,
        processedAt: now,
        resumeAttemptedAt: now,
      })
      .where(eq(providerEvents.id, id));
    return "processed" as const;
  };
  const collectFees = vi.fn(async () => undefined);
  const run = () =>
    resumeHeldEvents(
      { db, paused, process, collectFees },
      { now, workspaceId },
    );
  expect(await run()).toEqual({ resumed: 0 });
  expect(collectFees).not.toHaveBeenCalled();
  await run();
  expect(collectFees).toHaveBeenCalledWith(workspaceId, "2026-01");
});
