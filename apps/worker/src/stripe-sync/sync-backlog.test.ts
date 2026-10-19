import { randomBytes } from "node:crypto";
import { createDb, providerEvents, stripeConnections } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createBoss, declareQueues, jobs, type PgBoss } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import {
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
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { syncKeyConnection } from "./sync-events.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
const CREATED = 1_790_000_000;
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

// Equal timestamps also exercise backlogs that cannot be split by second.
const events = Array.from({ length: 1_507 }, (_, i) => ({
  id: `evt_${String(i + 1).padStart(4, "0")}`,
  object: "event",
  type: "invoice.paid",
  livemode: false,
  created: CREATED,
  data: { object: { id: `in_${i}` } },
}));

async function connection(eventsCursor: string | null) {
  const { workspaceId } = await seedWorkspace(db);
  const [row] = await db
    .insert(stripeConnections)
    .values({
      workspaceId,
      stripeAccountId: "acct_backlog",
      livemode: false,
      method: "restricted_key",
      apiKeyCiphertext: cipher.encrypt("rk_test_backlog"),
      eventsCursor,
      connectedAt: new Date((CREATED - 1) * 1000),
    })
    .returning();
  if (!row) throw new Error("no connection");
  return row;
}

/** Stripe returns descending pages, nearest the requested cursor first. */
function page({ query }: FakeRequest, available = events): FakeResponse {
  const before = query.get("ending_before");
  if (before === "evt_expired") {
    return {
      status: 404,
      body: {
        error: { type: "invalid_request_error", code: "resource_missing" },
      },
    };
  }
  const after = query.get("starting_after");
  const since = Number(query.get("created[gte]") ?? 0);
  const eligible = available.filter((event) => event.created >= since);
  const newer = eligible.filter((event) => !before || event.id > before);
  const older = newer.filter((event) => !after || event.id < after);
  const selected = before ? older.slice(0, 100) : older.slice(-100);
  return {
    status: 200,
    body: stripeList([...selected].reverse(), older.length > selected.length),
  };
}

function sync(connectionId: string, respond = page) {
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

const stored = () =>
  db
    .select({
      id: providerEvents.providerEventId,
      account: providerEvents.providerAccountId,
      livemode: providerEvents.livemode,
    })
    .from(providerEvents)
    .orderBy(asc(providerEvents.receivedAt), asc(providerEvents.id));

async function cursor(connectionId: string) {
  const [row] = await db
    .select({ cursor: stripeConnections.eventsCursor })
    .from(stripeConnections)
    .where(eq(stripeConnections.id, connectionId));
  return row?.cursor;
}

it.each([null, "evt_expired"])(
  "drains every page oldest first after recovering cursor %s",
  async (initialCursor) => {
    const row = await connection(initialCursor);
    const requests: FakeRequest[] = [];
    expect(
      await sync(row.id, (request) => {
        requests.push(request);
        return page(request);
      }),
    ).toEqual({ status: "synced", events: 1_000 });
    expect(
      requests.some((request) => request.query.has("starting_after")),
    ).toBe(true);
    expect((await stored()).map((event) => event.id)).toEqual(
      events.slice(0, 1_000).map((event) => event.id),
    );
    expect(await cursor(row.id)).toBe("evt_1000");

    if (initialCursor) {
      await db
        .update(stripeConnections)
        .set({ eventsCursor: "evt_expired" })
        .where(eq(stripeConnections.id, row.id));
      expect(await sync(row.id)).toEqual({ status: "synced", events: 1_000 });
      expect(await boss.findJobs(jobs.stripeEvent.name)).toHaveLength(1_000);
      expect(await cursor(row.id)).toBe("evt_1000");
    }

    expect(await sync(row.id)).toEqual({ status: "synced", events: 507 });
    expect(await sync(row.id)).toEqual({ status: "synced", events: 0 });
    expect(await stored()).toEqual(
      events.map((event) => ({
        id: event.id,
        account: "acct_backlog",
        livemode: false,
      })),
    );
    expect(await boss.findJobs(jobs.stripeEvent.name)).toHaveLength(
      events.length,
    );
    expect(await cursor(row.id)).toBe("evt_1507");
  },
  30_000,
);

it("leaves the cursor and queue untouched if fallback discovery fails", async () => {
  const row = await connection("evt_expired");
  const available = events.slice(0, 207);
  await expect(
    sync(row.id, (request) =>
      request.query.has("starting_after")
        ? { status: 500, body: { error: { type: "api_error" } } }
        : page(request, available),
    ),
  ).rejects.toThrow();
  expect(await stored()).toHaveLength(0);
  expect(await boss.findJobs(jobs.stripeEvent.name)).toHaveLength(0);
  expect(await cursor(row.id)).toBe("evt_expired");
  expect(await sync(row.id, (request) => page(request, available))).toEqual({
    status: "synced",
    events: 207,
  });
  expect(await cursor(row.id)).toBe("evt_0207");
  expect((await stored()).map((event) => event.id)).toEqual(
    available.map((event) => event.id),
  );
  expect(await boss.findJobs(jobs.stripeEvent.name)).toHaveLength(
    available.length,
  );
}, 30_000);

it("resumes after the last committed event when enqueue fails mid-run", async () => {
  const row = await connection(null);
  const available = events.slice(0, 207);
  const respond = (request: FakeRequest) => page(request, available);
  const realSend = boss.send.bind(boss);
  const send = vi.spyOn(boss, "send");
  send.mockImplementationOnce(realSend);
  send.mockRejectedValueOnce(new Error("queue unavailable"));
  try {
    await expect(sync(row.id, respond)).rejects.toThrow("queue unavailable");
  } finally {
    send.mockRestore();
  }
  expect((await stored()).map((event) => event.id)).toEqual(["evt_0001"]);
  expect(await cursor(row.id)).toBe("evt_0001");
  expect(await sync(row.id, respond)).toEqual({
    status: "synced",
    events: 206,
  });
  expect(await cursor(row.id)).toBe("evt_0207");
  expect((await stored()).map((event) => event.id)).toEqual(
    available.map((event) => event.id),
  );
  expect(await boss.findJobs(jobs.stripeEvent.name)).toHaveLength(
    available.length,
  );
}, 30_000);
