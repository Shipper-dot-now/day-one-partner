import { createDb, queueJobs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { createLogger } from "@dop/logger";
import {
  createJobQueue,
  createJobRunner,
  definitionOf,
  jobs,
} from "@dop/queue";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it, vi } from "vitest";
import { registerEmailJob } from "../email.ts";
import { runEmailCommand } from "./recovery.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 4 });
const boss = createJobQueue(db);
const deadline = () => new Date(Date.now() + 3600_000).toISOString();
function message(expiresAt = deadline()): Email {
  return {
    to: "private-recipient@example.test",
    expiresAt,
    template: {
      kind: "password-reset",
      name: "Private Name",
      actionUrl: "https://example.test/private-token",
    },
  };
}
beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** An email job as stored, written directly so any payload can be tested. */
async function stored(data: object) {
  const { settings } = definitionOf(jobs.email.name);
  const [row] = await db
    .insert(queueJobs)
    .values({
      name: jobs.email.name,
      data,
      keepUntil: new Date(Date.now() + 3600_000),
      retryLimit: settings.retryLimit,
      retryDelay: settings.retryDelay,
      retryBackoff: settings.retryBackoff,
      expireSeconds: settings.expireSeconds,
      deleteAfterSeconds: settings.deleteAfterSeconds,
    })
    .returning({ id: queueJobs.id });
  if (!row) throw new Error("Missing test job");
  return row.id;
}
const setState = (id: string, state: "active" | "completed" | "failed") =>
  db
    .update(queueJobs)
    .set({
      state,
      completedAt: state === "active" ? null : new Date(),
      lastError: state === "failed" ? "private provider failure" : null,
    })
    .where(eq(queueJobs.id, id));
async function failed(data: object) {
  const id = await stored(data);
  await setState(id, "failed");
  return id;
}
async function job(id: string) {
  const [found] = await boss.findJobs<Email>(jobs.email.name, { id });
  if (!found) throw new Error("Missing test job");
  return found;
}
it("inspects failed jobs with whitelisted metadata only", async () => {
  const email = message();
  const id = await failed(email);
  await stored(message());
  const result = await runEmailCommand(boss, { kind: "list" });
  expect(result).toEqual([
    {
      jobId: id,
      template: "password-reset",
      state: "failed",
      attempts: 1,
      deadline: email.expiresAt,
    },
  ]);
  expect(JSON.stringify(result)).not.toMatch(
    /private|example|https|output|data/,
  );
});
it("lists malformed payloads without exposing any supplied fields", async () => {
  const id = await failed({
    template: { kind: "private-template-secret" },
    to: "private@example.test",
  });
  expect(await runEmailCommand(boss, { kind: "list" })).toEqual([
    {
      jobId: id,
      template: "invalid",
      state: "failed",
      attempts: 1,
      deadline: null,
    },
  ]);
  await expect(
    runEmailCommand(boss, { kind: "retry", jobId: id }),
  ).rejects.toThrow("payload is invalid");
});
it("retries one failed job, once, without changing its payload or deadline", async () => {
  const email = message();
  const id = await failed(email);
  const before = await job(id);
  await runEmailCommand(boss, { kind: "retry", jobId: id });
  const after = await job(id);
  expect(after.state).toBe("created");
  expect(after.data).toEqual(email);
  expect(after.keepUntil).toEqual(before.keepUntil);
  await expect(
    runEmailCommand(boss, { kind: "retry", jobId: id }),
  ).rejects.toThrow("Only failed");
  const send = vi.fn().mockResolvedValue(undefined);
  const runner = createJobRunner({
    db,
    logger: createLogger("test", "silent"),
  });
  registerEmailJob(runner, {
    db,
    logger: createLogger("test", "silent"),
    emailTransport: { send },
  });
  try {
    await expect
      .poll(async () => (await job(id)).state, { timeout: 10_000 })
      .toBe("completed");
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await runner.stop();
  }
});
it.each([-1, 20_000])(
  "rejects expired or nearly expired payloads: %i",
  async (offset) => {
    const id = await failed(
      message(new Date(Date.now() + offset).toISOString()),
    );
    await expect(
      runEmailCommand(boss, { kind: "retry", jobId: id }),
    ).rejects.toThrow("deadline");
    expect((await job(id)).state).toBe("failed");
  },
);
it("rejects missing, queued, active and completed jobs", async () => {
  await expect(
    runEmailCommand(boss, { kind: "retry", jobId: crypto.randomUUID() }),
  ).rejects.toThrow("not found");
  const id = await stored(message());
  await expect(
    runEmailCommand(boss, { kind: "retry", jobId: id }),
  ).rejects.toThrow("Only failed");
  await setState(id, "active");
  await expect(
    runEmailCommand(boss, { kind: "retry", jobId: id }),
  ).rejects.toThrow("Only failed");
  await setState(id, "completed");
  await expect(
    runEmailCommand(boss, { kind: "retry", jobId: id }),
  ).rejects.toThrow("Only failed");
});

it("refuses retry after the job's deadline even when the payload's is later", async () => {
  const id = await failed(
    message(new Date(Date.now() + 24 * 3600_000).toISOString()),
  );
  const storedJob = await job(id);
  await expect(
    runEmailCommand(
      boss,
      { kind: "retry", jobId: id },
      new Date((storedJob.keepUntil?.getTime() ?? 0) + 1),
    ),
  ).rejects.toThrow("deadline");
  expect((await job(id)).state).toBe("failed");
});

it("concurrent retry requests grant only one extra attempt", async () => {
  const id = await failed(message());
  const results = await Promise.allSettled([
    runEmailCommand(boss, { kind: "retry", jobId: id }),
    runEmailCommand(boss, { kind: "retry", jobId: id }),
  ]);
  expect(
    results.filter((result) => result.status === "fulfilled"),
  ).toHaveLength(1);
  expect(results.filter((result) => result.status === "rejected")).toHaveLength(
    1,
  );
  expect((await job(id)).state).toBe("created");
});

it("reports failure when cleanup removes the job before retry", async () => {
  const id = await failed(message());
  const realRetry = boss.retry;
  const retry = vi
    .spyOn(boss, "retry")
    .mockImplementationOnce(async (name, target) => {
      await db.delete(queueJobs).where(eq(queueJobs.id, id));
      return await realRetry(name, target);
    });
  try {
    await expect(
      runEmailCommand(boss, { kind: "retry", jobId: id }),
    ).rejects.toThrow("Email retry was not applied");
  } finally {
    retry.mockRestore();
  }
});
