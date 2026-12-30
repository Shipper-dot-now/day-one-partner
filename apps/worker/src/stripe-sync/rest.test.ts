import { randomBytes } from "node:crypto";
import { createIpHasher } from "@dop/core";
import { createDb, stripeConnections } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { providerClients } from "@dop/providers";
import { createJobQueue, jobs } from "@dop/queue";
import { createStripeClient, createTokenCipher } from "@dop/stripe";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { type JobDeps, registerJobs } from "../jobs.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
const boss = createJobQueue(db);
const rest = vi.fn<(until: Date) => Promise<void>>(() => Promise.resolve());

type Handler = (
  batch: { data: unknown; retryCount: number }[],
) => Promise<void>;
const handlers = new Map<string, Handler>();
const registry = {
  work: (name: string, _options: unknown, handler: Handler) => {
    handlers.set(name, handler);
  },
  schedule: () => undefined,
};

function run(name: string, batch: Parameters<Handler>[0] = []): Promise<void> {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`no handler for ${name}`);
  return handler(batch);
}

const deps: JobDeps = {
  db,
  boss,
  logger: createLogger("worker", "silent"),
  cipher,
  emailTransport: { send: () => Promise.resolve() },
  hashIp: createIpHasher("test-secret"),
  stripeFor: () => Promise.reject(new Error("not used in this test")),
  webUrl: "http://localhost:3000",
  livemode: false,
  billing: null,
  automaticPayouts: false,
  managedPayouts: null,
  billingStripe: createStripeClient("sk_test_unused"),
  providerClients: providerClients(() =>
    Promise.reject(new Error("not used in this test")),
  ),
  client: fakeStripe(() => ({ status: 200, body: stripeList([]) })),
  keySyncRest: rest,
};
registerJobs(registry as never, deps);

beforeEach(async () => {
  await resetDatabase(url);
  rest.mockClear();
});
afterAll(async () => {
  await close();
});

async function connection(nextAt: Date, connectedAt = new Date("2026-01-01")) {
  const { workspaceId } = await seedWorkspace(db);
  const [row] = await db
    .insert(stripeConnections)
    .values({
      workspaceId,
      stripeAccountId: `acct_${randomBytes(4).toString("hex")}`,
      livemode: false,
      method: "restricted_key",
      apiKeyCiphertext: cipher.encrypt("rk_test_merchant"),
      eventsCursor: "evt_0",
      eventsNextSyncAt: nextAt,
      connectedAt,
    })
    .returning();
  if (!row) throw new Error("no connection");
  return row;
}

const queuedSyncs = async () =>
  (await boss.findJobs(jobs.stripeKeySync.name)).map((job) => job.data);

describe("the minutely check for restricted-key connections", () => {
  it("rests until the earliest next time when nothing is due", async () => {
    const soon = new Date(Date.now() + 5 * 60_000);
    await connection(new Date(Date.now() + 9 * 60_000));
    await connection(soon);
    await run(jobs.stripeKeySyncDue.name);
    expect(await queuedSyncs()).toEqual([]);
    expect(rest).toHaveBeenCalledWith(soon);
  });

  it("rests a quarter hour when there are no connections", async () => {
    const before = Date.now();
    await run(jobs.stripeKeySyncDue.name);
    const until = rest.mock.calls[0]?.[0];
    expect(until?.getTime()).toBeGreaterThanOrEqual(before + 15 * 60_000);
    expect(until?.getTime()).toBeLessThanOrEqual(Date.now() + 15 * 60_000);
  });

  it("queues only the connections that are due, and does not rest", async () => {
    const due = await connection(new Date(Date.now() - 1_000));
    await connection(new Date(Date.now() + 9 * 60_000));
    await run(jobs.stripeKeySyncDue.name);
    expect(await queuedSyncs()).toEqual([{ connectionId: due.id }]);
    expect(rest).not.toHaveBeenCalled();
  });
});

describe("fetching a connection reschedules it and tells the host", () => {
  it("moves a new connection to a minute away and rests until then", async () => {
    // A new key was connected during a rest that lasts a quarter hour.
    const added = await connection(new Date(), new Date());
    const other = await connection(new Date(Date.now() + 12 * 60_000));
    await run(jobs.stripeKeySync.name, [
      { data: { connectionId: added.id }, retryCount: 0 },
    ]);
    const [after] = await db
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.id, added.id));
    const until = rest.mock.calls[0]?.[0];
    expect(until).toEqual(after?.eventsNextSyncAt);
    expect(until?.getTime()).toBeLessThan(other.eventsNextSyncAt.getTime());
    expect(until?.getTime()).toBeLessThanOrEqual(Date.now() + 61_000);
  });
});
