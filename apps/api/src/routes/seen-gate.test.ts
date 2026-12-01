import { rateLimits, scriptSightings } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { kvSightingGate, type SightingKv } from "../tracking/sighting-gate.ts";

/** A KV namespace in memory, counting reads and the TTLs it was given. */
function fakeKv() {
  const store = new Map<string, string>();
  const ttls: number[] = [];
  const kv: SightingKv = {
    get: (key) => Promise.resolve(store.get(key) ?? null),
    put: (key, value, options) => {
      store.set(key, value);
      ttls.push(options.expirationTtl);
      return Promise.resolve();
    },
  };
  return { kv, store, ttls };
}

const state = fakeKv();
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ sightingGate: kvSightingGate(state.kv) });
});
beforeEach(async () => {
  await resetDatabase(t.databaseUrl);
  state.store.clear();
  state.ttls.length = 0;
});
afterAll(() => t.close());

function seen(key: string, origin = "https://www.acme.example") {
  return t.app.request("/v1/track/seen", {
    method: "POST",
    headers: { "Content-Type": "text/plain", Origin: origin },
    body: JSON.stringify({ key }),
  });
}

async function company() {
  const owner = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  return createWorkspace(t.app, owner, `ws-${crypto.randomUUID()}`);
}

const rows = () => t.deps.db.select().from(scriptSightings);
const forget = (workspaceId: string) =>
  t.deps.db
    .delete(scriptSightings)
    .where(eq(scriptSightings.workspaceId, workspaceId));
/** Requests the rate limiter has counted, which it does in the database. */
const limited = async () =>
  (await t.deps.db.select({ count: rateLimits.count }).from(rateLimits)).reduce(
    (sum, row) => sum + row.count,
    0,
  );

it("records the first report, then answers repeats without the database", async () => {
  const workspaceId = await company();
  const first = await seen(workspaceId);
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ backoffMs: 3 * 86_400_000 });
  expect(await rows()).toHaveLength(1);
  expect(state.ttls).toEqual([86_400]);

  // If the repeat reached Postgres, the deleted row would come back, and
  // the rate limiter would have counted it.
  await forget(workspaceId);
  const counted = await limited();
  expect(counted).toBe(1);
  const again = await seen(workspaceId);
  expect(again.status).toBe(200);
  expect(await again.json()).toEqual({ backoffMs: 3 * 86_400_000 });
  expect(again.headers.get("access-control-allow-origin")).toBe("*");
  expect(await rows()).toHaveLength(0);
  expect(await limited()).toBe(counted);
});

it("still limits reports the gate doesn't know", async () => {
  const before = await limited();
  expect((await seen("ws_nobody")).status).toBe(204);
  expect(await limited()).toBe(before + 1);
});

it("records a new host of the same workspace right away", async () => {
  const workspaceId = await company();
  await seen(workspaceId);
  await seen(workspaceId, "https://app.acme.example");
  expect((await rows()).map((r) => r.host).sort()).toEqual([
    "app.acme.example",
    "www.acme.example",
  ]);
});

it("records again once the day's note has expired", async () => {
  const workspaceId = await company();
  await seen(workspaceId);
  await forget(workspaceId);
  state.store.clear();
  await seen(workspaceId);
  expect(await rows()).toHaveLength(1);
});

it("notes nothing for an unknown key, so it never skips the lookup", async () => {
  const res = await seen("ws_nobody");
  expect(res.status).toBe(204);
  expect(state.store.size).toBe(0);
});

it("still records when the namespace fails", async () => {
  const broken = kvSightingGate({
    get: () => Promise.reject(new Error("kv down")),
    put: () => Promise.reject(new Error("kv down")),
  });
  await expect(broken.isFresh("a:b")).resolves.toBe(false);
  await expect(broken.markFresh("a:b")).resolves.toBeUndefined();
});
