import { randomBytes } from "node:crypto";
import { createDb, providerEvents, stripeConnections } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import {
  authenticationError,
  type FakeRequest,
  type FakeResponse,
  fakeStripe,
  stripeList,
} from "@dop/stripe/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import {
  dueKeyConnections,
  earliestKeySync,
  syncKeyConnection,
} from "./sync-events.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
const boss = createJobQueue(db);

beforeEach(() => resetDatabase(url));
afterAll(async () => {
  await close();
});

const event = (id: string) => ({
  id,
  object: "event",
  type: "invoice.paid",
  livemode: false,
  created: 1_790_000_000,
  data: { object: { id: `in_${id}` } },
});

async function keyConnection(
  eventsCursor: string | null = "evt_0",
  stripeAccountId = "acct_merchant",
) {
  const { workspaceId } = await seedWorkspace(db);
  const [connection] = await db
    .insert(stripeConnections)
    .values({
      workspaceId,
      stripeAccountId,
      livemode: false,
      method: "restricted_key",
      apiKeyCiphertext: cipher.encrypt("rk_test_merchant"),
      eventsCursor,
    })
    .returning();
  if (!connection) throw new Error("no connection");
  return connection;
}

function sync(connectionId: string, respond: (r: FakeRequest) => FakeResponse) {
  return syncKeyConnection(
    {
      db,
      boss,
      cipher,
      logger: createLogger("worker", "silent"),
      client: fakeStripe(respond),
    },
    connectionId,
  );
}

const storedEvents = () =>
  db
    .select({
      id: providerEvents.providerEventId,
      account: providerEvents.providerAccountId,
    })
    .from(providerEvents)
    .orderBy(asc(providerEvents.receivedAt));

describe("fetching a restricted-key connection's events", () => {
  it("records new events oldest first and moves the cursor to the newest", async () => {
    const connection = await keyConnection();
    const requests: FakeRequest[] = [];
    const outcome = await sync(connection.id, (request) => {
      requests.push(request);
      // Stripe lists newest first, even when paging forward.
      return {
        status: 200,
        body: stripeList([event("evt_2"), event("evt_1")]),
      };
    });

    expect(outcome).toEqual({ status: "synced", events: 2 });
    expect(requests[0]?.apiKey).toBe("rk_test_merchant");
    expect(requests[0]?.query.get("ending_before")).toBe("evt_0");
    expect(await storedEvents()).toEqual([
      { id: "evt_1", account: "acct_merchant" },
      { id: "evt_2", account: "acct_merchant" },
    ]);
    const [after] = await db
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.id, connection.id));
    expect(after?.eventsCursor).toBe("evt_2");
  });

  it("stores an event fetched twice only once", async () => {
    const connection = await keyConnection();
    const page = () => ({ status: 200, body: stripeList([event("evt_1")]) });
    await sync(connection.id, page);
    await db
      .update(stripeConnections)
      .set({ eventsCursor: "evt_0" })
      .where(eq(stripeConnections.id, connection.id));
    await sync(connection.id, page);
    expect(await storedEvents()).toHaveLength(1);
  });

  it("falls back to recent events when the cursor has expired", async () => {
    const connection = await keyConnection();
    const outcome = await sync(connection.id, ({ query, path }) => {
      if (query.get("ending_before") === "evt_0") {
        return {
          status: 404,
          body: {
            error: { type: "invalid_request_error", code: "resource_missing" },
          },
        };
      }
      if (path.endsWith("/evt_9")) return { status: 200, body: event("evt_9") };
      return {
        status: 200,
        body: stripeList(query.has("ending_before") ? [] : [event("evt_9")]),
      };
    });
    expect(outcome).toEqual({ status: "synced", events: 1 });
  });

  it("revokes the connection when the company deletes the key", async () => {
    const connection = await keyConnection();
    expect(await sync(connection.id, () => authenticationError)).toEqual({
      status: "revoked",
    });
    const [after] = await db
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.id, connection.id));
    expect(after?.status).toBe("revoked");
    expect(await sync(connection.id, () => authenticationError)).toEqual({
      status: "skipped",
    });
  });
});

describe("when the next fetch is due", () => {
  const at = new Date("2026-11-02T10:07:20Z");
  const syncAt = (
    connectionId: string,
    respond: (r: FakeRequest) => FakeResponse,
  ) =>
    syncKeyConnection(
      {
        db,
        boss,
        cipher,
        logger: createLogger("worker", "silent"),
        client: fakeStripe(respond),
        now: () => at,
      },
      connectionId,
    );
  const nextSync = async (id: string) =>
    (
      await db
        .select()
        .from(stripeConnections)
        .where(eq(stripeConnections.id, id))
    )[0];

  it("is a minute away after events arrive, and stays so for half an hour", async () => {
    const connection = await keyConnection();
    await syncAt(connection.id, () => ({
      status: 200,
      body: stripeList([event("evt_1")]),
    }));
    const after = await nextSync(connection.id);
    expect(after?.eventsNextSyncAt).toEqual(new Date(at.getTime() + 60_000));
    expect(after?.eventsActiveAt).toEqual(at);

    // 29 minutes later, an empty fetch is still a minute apart.
    const later = new Date(at.getTime() + 29 * 60_000);
    await db
      .update(stripeConnections)
      .set({ connectedAt: new Date("2026-01-01") })
      .where(eq(stripeConnections.id, connection.id));
    await syncKeyConnection(
      {
        db,
        boss,
        cipher,
        logger: createLogger("worker", "silent"),
        client: fakeStripe(() => ({ status: 200, body: stripeList([]) })),
        now: () => later,
      },
      connection.id,
    );
    expect((await nextSync(connection.id))?.eventsNextSyncAt).toEqual(
      new Date(later.getTime() + 60_000),
    );
  });

  it("backs off to the next quarter hour for a quiet, long-connected key", async () => {
    const connection = await keyConnection();
    await db
      .update(stripeConnections)
      .set({ connectedAt: new Date("2026-01-01") })
      .where(eq(stripeConnections.id, connection.id));
    await syncAt(connection.id, () => ({ status: 200, body: stripeList([]) }));
    expect((await nextSync(connection.id))?.eventsNextSyncAt).toEqual(
      new Date("2026-11-02T10:15:00Z"),
    );
  });

  it("treats a just-connected key as active", async () => {
    const connection = await keyConnection();
    await db
      .update(stripeConnections)
      .set({ connectedAt: new Date(at.getTime() - 60_000) })
      .where(eq(stripeConnections.id, connection.id));
    await syncAt(connection.id, () => ({ status: 200, body: stripeList([]) }));
    expect((await nextSync(connection.id))?.eventsNextSyncAt).toEqual(
      new Date(at.getTime() + 60_000),
    );
  });

  it("lists the due connections and the earliest of the rest", async () => {
    const due = await keyConnection();
    const waiting = await keyConnection("evt_0", "acct_other");
    const later = new Date(at.getTime() + 5 * 60_000);
    await db
      .update(stripeConnections)
      .set({ eventsNextSyncAt: new Date(at.getTime() - 1) })
      .where(eq(stripeConnections.id, due.id));
    await db
      .update(stripeConnections)
      .set({ eventsNextSyncAt: later })
      .where(eq(stripeConnections.id, waiting.id));
    expect(await dueKeyConnections(db, at)).toEqual({
      due: [due.id],
      nextAt: later,
    });
    expect(await earliestKeySync(db)).toEqual(new Date(at.getTime() - 1));
  });

  it("knows of no time when there are no connections", async () => {
    expect(await dueKeyConnections(db, at)).toEqual({ due: [], nextAt: null });
    expect(await earliestKeySync(db)).toBeNull();
  });
});
