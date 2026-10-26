import { createDb, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import type { JobQueue } from "@dop/queue";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { requeueStuckEvents } from "./stuck.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
const NOW = new Date("2026-10-25T03:00:00Z");
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** A queue that records what it was asked to queue. */
function fakeBoss() {
  const sent: { name: string; data: unknown }[] = [];
  const boss = {
    send: (name: string, data: unknown) => {
      sent.push({ name, data });
      return Promise.resolve("job");
    },
  } as unknown as JobQueue;
  return { boss, sent };
}

async function event(input: {
  receivedAt: Date;
  processed?: boolean;
  provider?: "stripe" | "stripe_billing";
}) {
  const [row] = await db
    .insert(providerEvents)
    .values({
      provider: input.provider ?? "stripe",
      providerEventId: `evt_${crypto.randomUUID()}`,
      livemode: false,
      type: "checkout.session.completed",
      payload: {},
      receivedAt: input.receivedAt,
      processedAt: input.processed ? input.receivedAt : null,
      lastError: input.processed ? null : "unexpected shape",
    })
    .returning();
  if (!row) throw new Error("no event row");
  return row;
}

describe("requeueStuckEvents", () => {
  it("gives events that ran out of retries another try, on their own queue", async () => {
    const stuck = await event({ receivedAt: hoursAgo(30) });
    const billing = await event({
      receivedAt: hoursAgo(40),
      provider: "stripe_billing",
    });
    await event({ receivedAt: hoursAgo(2) }); // still retrying
    await event({ receivedAt: hoursAgo(30), processed: true });
    await event({ receivedAt: hoursAgo(24 * 40) }); // too old
    const { boss, sent } = fakeBoss();

    expect(await requeueStuckEvents({ db, boss, logger }, NOW)).toEqual({
      requeued: 2,
    });
    expect(sent).toEqual(
      expect.arrayContaining([
        { name: "stripe-event", data: { eventId: stuck.id } },
        { name: "billing-event", data: { eventId: billing.id } },
      ]),
    );
  });
});
