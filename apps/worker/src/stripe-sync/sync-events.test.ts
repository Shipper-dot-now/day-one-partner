import { randomBytes } from "node:crypto";
import { createDb, providerEvents, stripeConnections } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createBoss, declareQueues, type PgBoss } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import {
  authenticationError,
  type FakeRequest,
  type FakeResponse,
  fakeStripe,
  stripeList,
} from "@dop/stripe/testing";
import { asc, eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from "vitest";
import { syncKeyConnection } from "./sync-events.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
let boss: PgBoss;

beforeAll(async () => {
  boss = createBoss(url, "producer");
  await boss.start();
  await declareQueues(boss);
});
beforeEach(() => resetDatabase(url));
afterAll(async () => {
  await boss.stop({ graceful: false, close: true });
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

async function keyConnection(eventsCursor: string | null = "evt_0") {
  const { workspaceId } = await seedWorkspace(db);
  const [connection] = await db
    .insert(stripeConnections)
    .values({
      workspaceId,
      stripeAccountId: "acct_merchant",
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
