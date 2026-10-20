import { stripeConnections } from "@dop/db";
import { jobs } from "@dop/queue";
import { createConnectionStore } from "@dop/stripe";
import {
  authenticationError,
  type FakeRequest,
  type FakeResponse,
} from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import {
  cipher,
  connection,
  cursor,
  db,
  events,
  page,
  queue,
  recovery,
  stored,
  sync,
} from "../test/sync-backlog-harness.ts";

function failOnPage(failureAt: number) {
  let requested = 0;
  return (request: FakeRequest): FakeResponse => {
    if (request.path === "/v1/events") requested += 1;
    if (requested === failureAt) {
      return { status: 500, body: { error: { type: "api_error" } } };
    }
    return page(request);
  };
}

it("does not revoke a replacement key after an old key's authentication error", async () => {
  const row = await connection(null);
  const userId = row.connectedByUserId;
  if (!userId) throw new Error("Missing connecting user");
  const store = createConnectionStore({
    db,
    cipher,
    oauth: {
      authorizeUrl: () => "unused",
      exchangeCode: () => Promise.reject(new Error("unused")),
      refresh: () => Promise.reject(new Error("unused")),
    },
  });
  expect(
    await sync(row.id, async () => {
      await store.saveKey({
        workspaceId: row.workspaceId,
        userId,
        stripeAccountId: row.stripeAccountId,
        livemode: false,
        apiKey: "rk_test_replacement",
        eventsCursor: "evt_replacement",
      });
      return authenticationError;
    }),
  ).toEqual({ status: "skipped" });
  expect(await recovery(row.id)).toMatchObject({
    status: "active",
    eventsCursor: "evt_replacement",
    eventsRecoveryCursor: null,
    eventsRecoveryReady: false,
  });
});

it("keeps its ready anchor if the first event transaction fails", async () => {
  const row = await connection(null);
  const available = events.slice(0, 207);
  const respond = (request: FakeRequest) => page(request, available);
  const send = vi
    .spyOn(queue(), "send")
    .mockRejectedValueOnce(new Error("queue unavailable"));
  try {
    await expect(sync(row.id, respond)).rejects.toThrow("queue unavailable");
  } finally {
    send.mockRestore();
  }
  expect(await recovery(row.id)).toMatchObject({
    eventsCursor: null,
    eventsRecoveryCursor: "evt_0001",
    eventsRecoveryReady: true,
    eventsSyncedAt: null,
  });
  expect(await stored()).toHaveLength(0);
  const requests: FakeRequest[] = [];
  expect(
    await sync(row.id, (request) => {
      requests.push(request);
      return respond(request);
    }),
  ).toEqual({ status: "synced", events: 207 });
  expect(requests[0]?.path).toBe("/v1/events/evt_0001");
  expect(await queue().findJobs(jobs.stripeEvent.name)).toHaveLength(
    available.length,
  );
});

it("finishes empty discovery without leaving a recovery anchor", async () => {
  const row = await connection(null);
  expect(await sync(row.id, (request) => page(request, []))).toEqual({
    status: "synced",
    events: 0,
  });
  expect(await recovery(row.id)).toMatchObject({
    eventsRecoveryCursor: null,
    eventsRecoveryReady: false,
    eventsCursor: null,
  });
  expect((await recovery(row.id))?.eventsSyncedAt).toBeInstanceOf(Date);
});

it("keeps discovery progress across repeated late page failures", async () => {
  const row = await connection(null);
  await expect(sync(row.id, failOnPage(3))).rejects.toThrow();
  expect(await recovery(row.id)).toMatchObject({
    eventsRecoveryCursor: "evt_1308",
    eventsRecoveryReady: false,
    eventsCursor: null,
    eventsSyncedAt: null,
  });
  await expect(sync(row.id, failOnPage(2))).rejects.toThrow();
  expect(await recovery(row.id)).toMatchObject({
    eventsRecoveryCursor: "evt_1208",
    eventsRecoveryReady: false,
    eventsSyncedAt: null,
  });
  expect(await stored()).toHaveLength(0);
  const requests: FakeRequest[] = [];
  expect(
    await sync(row.id, (request) => {
      requests.push(request);
      return page(request);
    }),
  ).toEqual({ status: "recovering", events: 0 });
  expect(requests).toHaveLength(10);
  expect(requests[0]?.query.get("starting_after")).toBe("evt_1208");
  expect(await recovery(row.id)).toMatchObject({
    eventsRecoveryCursor: "evt_0208",
  });
  expect(await sync(row.id)).toEqual({ status: "synced", events: 1_000 });
  expect((await stored()).map((event) => event.id)).toEqual(
    events.slice(0, 1_000).map((event) => event.id),
  );
  expect(await recovery(row.id)).toMatchObject({
    eventsRecoveryCursor: null,
    eventsRecoveryReady: false,
  });
  expect(await sync(row.id)).toEqual({ status: "synced", events: 507 });
  expect(await queue().findJobs(jobs.stripeEvent.name)).toHaveLength(
    events.length,
  );
}, 30_000);

it.each([false, true])(
  "restarts safely when a recovery anchor expires (ready=%s)",
  async (ready) => {
    const row = await connection("evt_expired");
    await db
      .update(stripeConnections)
      .set({
        eventsRecoveryCursor: "evt_missing",
        eventsRecoveryReady: ready,
      })
      .where(eq(stripeConnections.id, row.id));
    expect(await sync(row.id)).toEqual({ status: "recovering", events: 0 });
    expect(await recovery(row.id)).toMatchObject({
      eventsRecoveryCursor: null,
      eventsRecoveryReady: false,
      eventsSyncedAt: null,
    });
    expect(await stored()).toHaveLength(0);
    const available = events.slice(0, 207);
    expect(await sync(row.id, (request) => page(request, available))).toEqual({
      status: "synced",
      events: 207,
    });
    expect(await cursor(row.id)).toBe("evt_0207");
  },
);
