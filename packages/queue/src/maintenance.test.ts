import { createDb, queueJobs, queueScheduleRuns } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { createJobQueue, enqueueEmail } from "./index.ts";
import { fireSchedules, maintainQueue, schedule } from "./maintenance.ts";
import { claimJobs } from "./store.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 4 });
const queue = createJobQueue(db);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const row = async (id: string) =>
  (await db.select().from(queueJobs).where(eq(queueJobs.id, id)))[0];

describe("maintainQueue", () => {
  it("counts a run whose worker stopped reporting in as a failed try", async () => {
    const id = await queue.send("stripe-event", {
      eventId: crypto.randomUUID(),
    });
    await claimJobs(db, "stripe-event", 1);
    await db
      .update(queueJobs)
      .set({ lockedUntil: sql`now() - interval '1 second'` })
      .where(eq(queueJobs.id, id ?? ""));
    expect(await maintainQueue(db)).toMatchObject({ expired: 1 });
    expect(await row(id ?? "")).toMatchObject({
      state: "created",
      retryCount: 1,
    });
  });

  it("drops an email that couldn't go out before its links expired", async () => {
    await enqueueEmail(queue, {
      to: "ada@example.test",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      template: {
        kind: "verification",
        name: "Ada",
        actionUrl: "https://app.example.test/verify",
      },
    });
    const [email] = await db.select().from(queueJobs);
    await db
      .update(queueJobs)
      .set({ keepUntil: sql`now() - interval '1 second'` })
      .where(eq(queueJobs.id, email?.id ?? ""));
    expect(await claimJobs(db, "email", 1)).toEqual([]);
    expect(await maintainQueue(db)).toMatchObject({ cancelled: 1 });
    expect(await row(email?.id ?? "")).toMatchObject({ state: "cancelled" });
  });

  it("deletes finished jobs once they've been kept long enough", async () => {
    const id = await queue.send("stuck-events", {});
    await db
      .update(queueJobs)
      .set({
        state: "completed",
        completedAt: sql`now() - interval '2 days'`,
      })
      .where(eq(queueJobs.id, id ?? ""));
    expect(await maintainQueue(db)).toMatchObject({ deleted: 1 });
    expect(await row(id ?? "")).toBeUndefined();
  });
});

describe("fireSchedules", () => {
  const daily = schedule("reconcile-due", "15 3 * * *");
  const due = new Date("2026-10-25T03:15:20Z");

  it("queues a schedule once for its minute, however many workers ask", async () => {
    const results = await Promise.all([
      fireSchedules(db, [daily], due),
      fireSchedules(db, [daily], due),
      fireSchedules(db, [daily], new Date("2026-10-25T03:15:50Z")),
    ]);
    expect(results.flat()).toEqual(["reconcile-due"]);
    expect(await db.select().from(queueJobs)).toHaveLength(1);
  });

  it("queues nothing outside its schedule", async () => {
    expect(
      await fireSchedules(db, [daily], new Date("2026-10-25T03:16:00Z")),
    ).toEqual([]);
    expect(await db.select().from(queueScheduleRuns)).toEqual([]);
  });

  it("skips a run while the last one is still going", async () => {
    await queue.send("reconcile-due", {});
    await claimJobs(db, "reconcile-due", 1);
    expect(await fireSchedules(db, [daily], due)).toEqual([]);
    expect(await db.select().from(queueJobs)).toHaveLength(1);
  });

  it("refuses a schedule for a job type that doesn't exist", () => {
    expect(() => schedule("no-such-job", "* * * * *")).toThrow(/Unknown/);
    expect(() => schedule("reconcile-due", "nonsense")).toThrow(RangeError);
  });
});
