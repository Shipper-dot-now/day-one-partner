import { createDb, queueJobs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { createJobQueue } from "./index.ts";
import { claimJobs, completeJob, failJob } from "./store.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 4 });
const queue = createJobQueue(db);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const CONNECTION = "01a1a1a1-0000-7000-8000-000000000001";
const row = async (id: string) =>
  (await db.select().from(queueJobs).where(eq(queueJobs.id, id)))[0];
/** Moves a job's clock: makes it due now, as if its wait had passed. */
const makeDue = (id: string) =>
  db
    .update(queueJobs)
    .set({ startAfter: sql`now() - interval '1 second'` })
    .where(eq(queueJobs.id, id));

describe("sending", () => {
  it("checks the payload against the job type", async () => {
    await expect(
      queue.send("stripe-event", { eventId: "not-a-uuid" }),
    ).rejects.toThrow();
    await expect(queue.send("no-such-job", {})).rejects.toThrow(/Unknown/);
  });

  it("holds a delayed job until its time", async () => {
    const id = await queue.send(
      "usage-recount",
      { workspaceId: "ws_1" },
      { startAfter: 300, singletonKey: "ws_1" },
    );
    expect(await claimJobs(db, "usage-recount", 5)).toEqual([]);
    await makeDue(id ?? "");
    expect((await claimJobs(db, "usage-recount", 5)).map((j) => j.id)).toEqual([
      id,
    ]);
  });

  it("writes the job with the caller's transaction, or not at all", async () => {
    await db
      .transaction(async (tx) => {
        await queue.send("stuck-events", {}, { db: tx });
        throw new Error("rolled back");
      })
      .catch(() => undefined);
    expect(await db.select().from(queueJobs)).toEqual([]);
  });
});

describe("duplicates", () => {
  it("allows one waiting-or-running exclusive job per key", async () => {
    const data = { connectionId: CONNECTION };
    const first = await queue.send("stripe-key-sync", data, {
      singletonKey: CONNECTION,
    });
    expect(first).not.toBeNull();
    expect(
      await queue.send("stripe-key-sync", data, { singletonKey: CONNECTION }),
    ).toBeNull();
    const [claimed] = await claimJobs(db, "stripe-key-sync", 1);
    expect(
      await queue.send("stripe-key-sync", data, { singletonKey: CONNECTION }),
    ).toBeNull();
    if (!claimed) throw new Error("not claimed");
    await completeJob(db, claimed);
    expect(
      await queue.send("stripe-key-sync", data, { singletonKey: CONNECTION }),
    ).not.toBeNull();
  });

  it("keeps one waiting stately job per key, and runs one at a time", async () => {
    const recount = () =>
      queue.send(
        "usage-recount",
        { workspaceId: "ws_1" },
        { singletonKey: "ws_1" },
      );
    const first = await recount();
    expect(await recount()).toBeNull();
    const [running] = await claimJobs(db, "usage-recount", 5);
    expect(running?.id).toBe(first);
    // While it runs, one more may wait, but not start.
    const next = await recount();
    expect(next).not.toBeNull();
    expect(await recount()).toBeNull();
    expect(await claimJobs(db, "usage-recount", 5)).toEqual([]);
    if (!running) throw new Error("not claimed");
    await completeJob(db, running);
    expect((await claimJobs(db, "usage-recount", 5)).map((j) => j.id)).toEqual([
      next,
    ]);
  });
});

describe("running", () => {
  it("hands each job to one claimer, however many ask at once", async () => {
    const ids = await Promise.all(
      Array.from({ length: 6 }, () =>
        queue.send("stripe-event", { eventId: crypto.randomUUID() }),
      ),
    );
    const claims = await Promise.all(
      Array.from({ length: 4 }, () => claimJobs(db, "stripe-event", 2)),
    );
    const claimed = claims.flat().map((job) => job.id);
    expect(new Set(claimed).size).toBe(claimed.length);
    expect(claimed.sort()).toEqual([...ids].sort());
  });

  it("retries a failed run after its delay, backing off, then fails it for good", async () => {
    const id = await queue.send("stripe-event", {
      eventId: crypto.randomUUID(),
    });
    const [run] = await claimJobs(db, "stripe-event", 1);
    if (!run) throw new Error("not claimed");
    await failJob(db, run, "boom");
    const retrying = await row(id ?? "");
    expect(retrying).toMatchObject({ state: "created", retryCount: 1 });
    expect(retrying?.lastError).toBe("boom");
    expect(await claimJobs(db, "stripe-event", 1)).toEqual([]);

    // On its last allowed try, a failure is final.
    await db
      .update(queueJobs)
      .set({ retryCount: 150 })
      .where(eq(queueJobs.id, id ?? ""));
    await makeDue(id ?? "");
    const [last] = await claimJobs(db, "stripe-event", 1);
    if (!last) throw new Error("not claimed");
    await failJob(db, last, "boom again");
    expect(await row(id ?? "")).toMatchObject({ state: "failed" });
  });

  it("won't let a run that overran settle the run that replaced it", async () => {
    const id = await queue.send("stripe-event", {
      eventId: crypto.randomUUID(),
    });
    const [stale] = await claimJobs(db, "stripe-event", 1);
    if (!stale) throw new Error("not claimed");
    await failJob(db, stale, "lease lapsed");
    await makeDue(id ?? "");
    const [fresh] = await claimJobs(db, "stripe-event", 1);
    if (!fresh) throw new Error("not claimed again");

    await completeJob(db, stale);
    expect(await row(id ?? "")).toMatchObject({ state: "active" });
    await completeJob(db, fresh);
    expect(await row(id ?? "")).toMatchObject({ state: "completed" });
  });

  it("reports a job's state for the API", async () => {
    const id = await queue.send("stuck-events", {});
    expect(await queue.getJobById("stuck-events", id ?? "")).toMatchObject({
      state: "created",
    });
    expect(await queue.getJobById("reconcile-due", id ?? "")).toBeNull();
  });
});
