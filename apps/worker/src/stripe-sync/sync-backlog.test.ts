import { stripeConnections } from "@dop/db";
import { jobs } from "@dop/queue";
import type { FakeRequest } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import {
  connection,
  cursor,
  db,
  events,
  page,
  queue,
  stored,
  sync,
} from "../test/sync-backlog-harness.ts";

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
    ).toEqual({ status: "recovering", events: 0 });
    expect(
      requests.some((request) => request.query.has("starting_after")),
    ).toBe(true);
    expect(await stored()).toHaveLength(0);
    expect(await cursor(row.id)).toBe(initialCursor);
    expect(await sync(row.id)).toEqual({ status: "synced", events: 1_000 });
    expect((await stored()).map((event) => event.id)).toEqual(
      events.slice(0, 1_000).map((event) => event.id),
    );
    expect(await cursor(row.id)).toBe("evt_1000");

    if (initialCursor) {
      await db
        .update(stripeConnections)
        .set({ eventsCursor: "evt_expired" })
        .where(eq(stripeConnections.id, row.id));
      expect(await sync(row.id)).toEqual({ status: "recovering", events: 0 });
      expect(await sync(row.id)).toEqual({ status: "synced", events: 1_000 });
      expect(await queue().findJobs(jobs.stripeEvent.name)).toHaveLength(1_000);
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
    expect(await queue().findJobs(jobs.stripeEvent.name)).toHaveLength(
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
  expect(await queue().findJobs(jobs.stripeEvent.name)).toHaveLength(0);
  expect(await cursor(row.id)).toBe("evt_expired");
  expect(await sync(row.id, (request) => page(request, available))).toEqual({
    status: "synced",
    events: 207,
  });
  expect(await cursor(row.id)).toBe("evt_0207");
  expect((await stored()).map((event) => event.id)).toEqual(
    available.map((event) => event.id),
  );
  expect(await queue().findJobs(jobs.stripeEvent.name)).toHaveLength(
    available.length,
  );
}, 30_000);

it("resumes after the last committed event when enqueue fails mid-run", async () => {
  const row = await connection(null);
  const available = events.slice(0, 207);
  const respond = (request: FakeRequest) => page(request, available);
  const boss = queue();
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
  expect(await queue().findJobs(jobs.stripeEvent.name)).toHaveLength(
    available.length,
  );
}, 30_000);
