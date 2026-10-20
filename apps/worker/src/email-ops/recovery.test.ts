import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { createLogger } from "@dop/logger";
import { createBoss, declareQueues, jobs, type PgBoss } from "@dop/queue";
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { registerEmailJob } from "../email.ts";
import { runEmailCommand } from "./recovery.ts";

const url = inject("databaseUrl");
let boss: PgBoss;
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
beforeAll(async () => {
  boss = createBoss(url, "producer");
  await boss.start();
  await declareQueues(boss);
});
beforeEach(() => resetDatabase(url));
afterAll(() => boss.stop({ graceful: false, close: true }));

async function stored(data: object) {
  const id = await boss.send(jobs.email.name, data, {
    retryLimit: 0,
    retentionSeconds: 3600,
  });
  if (!id) throw new Error("Missing test job");
  return id;
}
async function failed(data: object) {
  const id = await stored(data);
  await boss.fetch(jobs.email.name);
  await boss.fail(jobs.email.name, id, { message: "private provider failure" });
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
it("retries one failed job without changing its payload or retention", async () => {
  const email = message();
  const id = await failed(email);
  const before = await job(id);
  await runEmailCommand(boss, { kind: "retry", jobId: id });
  const after = await job(id);
  expect(after.state).toBe("retry");
  expect(after.data).toEqual(email);
  expect(after.keepUntil).toEqual(before.keepUntil);
  expect(after.retryLimit).toBe(before.retryLimit + 1);
  await expect(
    runEmailCommand(boss, { kind: "retry", jobId: id }),
  ).rejects.toThrow("Only failed");
  const send = vi.fn().mockResolvedValue(undefined);
  await registerEmailJob(boss, {
    logger: createLogger("test", "silent"),
    emailTransport: { send },
  });
  try {
    await expect
      .poll(async () => (await job(id)).state, { timeout: 10_000 })
      .toBe("completed");
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await boss.offWork(jobs.email.name);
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
  await boss.fetch(jobs.email.name);
  await expect(
    runEmailCommand(boss, { kind: "retry", jobId: id }),
  ).rejects.toThrow("Only failed");
  await boss.complete(jobs.email.name, id);
  await expect(
    runEmailCommand(boss, { kind: "retry", jobId: id }),
  ).rejects.toThrow("Only failed");
});

it("refuses retry after queue retention even when payload deadline is later", async () => {
  const id = await failed(
    message(new Date(Date.now() + 24 * 3600_000).toISOString()),
  );
  const storedJob = await job(id);
  await expect(
    runEmailCommand(
      boss,
      { kind: "retry", jobId: id },
      new Date(storedJob.keepUntil.getTime() + 1),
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
  expect((await job(id)).retryLimit).toBe(1);
});

it("reports failure when cleanup removes the job before retry", async () => {
  const id = await failed(message());
  const retry = vi
    .spyOn(boss, "retry")
    .mockImplementationOnce(async (name, target) => {
      await boss.deleteJob(name, id);
      return boss.retry(name, target);
    });
  try {
    await expect(
      runEmailCommand(boss, { kind: "retry", jobId: id }),
    ).rejects.toThrow("Email retry was not applied");
  } finally {
    retry.mockRestore();
  }
});
