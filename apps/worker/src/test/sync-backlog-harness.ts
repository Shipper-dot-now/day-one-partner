import { randomBytes } from "node:crypto";
import { createDb, providerEvents, stripeConnections } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createBoss, declareQueues, type PgBoss } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import {
  type FakeRequest,
  type FakeResponse,
  fakeStripe,
  stripeList,
} from "@dop/stripe/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, inject } from "vitest";
import { syncKeyConnection } from "../stripe-sync/sync-events.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });

export { db };

export const cipher = createTokenCipher(randomBytes(32).toString("base64"));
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
export const events = Array.from({ length: 1_507 }, (_, i) => ({
  id: `evt_${String(i + 1).padStart(4, "0")}`,
  object: "event",
  type: "invoice.paid",
  livemode: false,
  created: CREATED,
  data: { object: { id: `in_${i}` } },
}));

export async function connection(eventsCursor: string | null) {
  const { workspaceId, userId } = await seedWorkspace(db);
  const [row] = await db
    .insert(stripeConnections)
    .values({
      workspaceId,
      connectedByUserId: userId,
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
export function page(
  { query, path }: FakeRequest,
  available = events,
): FakeResponse {
  if (path.startsWith("/v1/events/")) {
    const found = available.find((event) => path === `/v1/events/${event.id}`);
    return found
      ? { status: 200, body: found }
      : {
          status: 404,
          body: {
            error: { type: "invalid_request_error", code: "resource_missing" },
          },
        };
  }
  const before = query.get("ending_before");
  const after = query.get("starting_after");
  if (
    before === "evt_expired" ||
    (after && !available.some((event) => event.id === after))
  ) {
    return {
      status: 404,
      body: {
        error: { type: "invalid_request_error", code: "resource_missing" },
      },
    };
  }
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

export function sync(
  connectionId: string,
  respond: (
    request: FakeRequest,
  ) => FakeResponse | Promise<FakeResponse> = page,
) {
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

export const stored = () =>
  db
    .select({
      id: providerEvents.providerEventId,
      account: providerEvents.providerAccountId,
      livemode: providerEvents.livemode,
    })
    .from(providerEvents)
    .orderBy(asc(providerEvents.receivedAt), asc(providerEvents.id));

export async function cursor(connectionId: string) {
  const [row] = await db
    .select({ cursor: stripeConnections.eventsCursor })
    .from(stripeConnections)
    .where(eq(stripeConnections.id, connectionId));
  return row?.cursor;
}

export function queue() {
  return boss;
}

export async function recovery(connectionId: string) {
  const [row] = await db
    .select()
    .from(stripeConnections)
    .where(eq(stripeConnections.id, connectionId));
  return row;
}
