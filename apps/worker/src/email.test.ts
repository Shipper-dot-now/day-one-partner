import { createDb, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createEnchargeTransport, type Email } from "@dop/email";
import { createLogger } from "@dop/logger";
import {
  createBoss,
  declareQueues,
  enqueueEmail,
  jobs,
  type PgBoss,
  transactionDb,
} from "@dop/queue";
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { registerEmailJob } from "./email.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
const log = vi.spyOn(logger, "info");
const warning = vi.spyOn(logger, "warn");
const fetchFn = vi.fn<typeof fetch>();
let boss: PgBoss;

beforeAll(async () => {
  boss = createBoss(url, "worker");
  await boss.start();
  await declareQueues(boss);
  await registerEmailJob(boss, {
    logger,
    emailTransport: createEnchargeTransport({
      apiKey: "private-provider-key",
      from: { email: "accounts@example.test", name: "Day One Partner" },
      fetchFn,
    }),
  });
});
beforeEach(async () => {
  await resetDatabase(url);
  fetchFn.mockReset().mockResolvedValue(new Response(null, { status: 202 }));
  log.mockClear();
  warning.mockClear();
});
afterAll(async () => {
  await boss.stop({ graceful: false, close: true });
  await close();
});

function message(
  expiresAt = new Date(Date.now() + 3600_000).toISOString(),
): Email {
  return {
    to: "ada@example.test",
    expiresAt,
    template: {
      kind: "password-reset",
      name: "Ada",
      actionUrl: "https://example.test/reset/private-link-token",
    },
  };
}

async function jobState(id: string) {
  return (await boss.findJobs<Email>(jobs.email.name, { id }))[0];
}

it("delivers a persisted message through the registered worker", async () => {
  await enqueueEmail(boss, message());
  const [job] = await boss.findJobs<Email>(jobs.email.name);
  if (!job) throw new Error("Email was not persisted");
  await expect
    .poll(async () => (await jobState(job.id))?.state, {
      timeout: 10_000,
      interval: 100,
    })
    .toBe("completed");
  expect(fetchFn).toHaveBeenCalledOnce();
  const [, init] = fetchFn.mock.calls[0] ?? [];
  expect(JSON.parse(String(init?.body))).toMatchObject({
    to: "ada@example.test",
    subject: "Reset your Day One Partner password",
  });
  const logs = JSON.stringify(log.mock.calls);
  expect(logs).toContain('"template":"password-reset"');
  expect(logs).not.toMatch(
    /private-link-token|private-provider-key|ada@example|<html/,
  );
});

it("retries provider failure and stores only a sanitized error", {
  timeout: 15_000,
}, async () => {
  fetchFn.mockResolvedValueOnce(
    new Response("private-link-token private-provider-key <html>", {
      status: 503,
    }),
  );
  const id = await boss.send(jobs.email.name, message(), {
    retryDelay: 2,
    retryBackoff: false,
  });
  if (!id) throw new Error("Email was not persisted");
  await expect
    .poll(async () => (await jobState(id))?.state, {
      timeout: 10_000,
      interval: 100,
    })
    .toBe("retry");
  const failed = await jobState(id);
  expect(JSON.stringify(failed?.output)).toContain(
    "Encharge rejected email (HTTP 503)",
  );
  expect(JSON.stringify(failed?.output)).not.toMatch(
    /private-link-token|private-provider-key|<html/,
  );
  expect(JSON.stringify(warning.mock.calls)).toContain('"status":503');
  expect(JSON.stringify(warning.mock.calls)).not.toMatch(
    /private-link-token|private-provider-key|ada@example|<html/,
  );
  await expect
    .poll(async () => (await jobState(id))?.state, {
      timeout: 10_000,
      interval: 100,
    })
    .toBe("completed");
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect((await jobState(id))?.retryCount).toBe(1);
});

it("discards expired links without sending or retrying", async () => {
  const id = await boss.send(
    jobs.email.name,
    message(new Date(0).toISOString()),
  );
  if (!id) throw new Error("Email was not persisted");
  await expect
    .poll(async () => (await jobState(id))?.state, {
      timeout: 10_000,
      interval: 100,
    })
    .toBe("completed");
  expect(fetchFn).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).toContain('"outcome":"expired"');
});

it("rolls back a business write and its queued email together", async () => {
  await expect(
    db.transaction(async (tx) => {
      await tx.insert(providerEvents).values({
        provider: "stripe",
        providerEventId: "evt_email_rollback",
        livemode: false,
        type: "invoice.paid",
        payload: {},
      });
      await enqueueEmail(boss, message(), { db: transactionDb(tx) });
      throw new Error("Rollback test");
    }),
  ).rejects.toThrow("Rollback test");
  expect(await boss.findJobs(jobs.email.name)).toHaveLength(0);
  expect(await db.select().from(providerEvents)).toHaveLength(0);
  expect(fetchFn).not.toHaveBeenCalled();
});
