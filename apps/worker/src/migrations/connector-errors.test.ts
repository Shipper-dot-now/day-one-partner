import { createDb, migrationConnectors } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { SourceUnavailable } from "@dop/migrations/connectors";
import { createBoss, declareQueues, jobs, type PgBoss } from "@dop/queue";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, inject, it } from "vitest";
import { seedProgram } from "../test/fixtures.ts";
import { connectorJobError } from "./connector-errors.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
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
it("bounds deferred source retries, saves their position and lets old claims finish harmlessly", async () => {
  const ctx = await seedProgram(db);
  const id = crypto.randomUUID();
  await db.insert(migrationConnectors).values({
    id,
    workspaceId: ctx.workspaceId,
    requestedByUserId: ctx.userId,
    source: "rewardful",
    stripeConnectionId: crypto.randomUUID(),
    livemode: false,
    step: 1,
  });
  const queueId = await boss.send(jobs.migrationConnector.name, {
    connectorId: id,
    step: 1,
  });
  if (!queueId) throw new Error("No job");
  const job = await boss.getJobById<{
    connectorId: string;
    step: number;
    sourceRetries: number;
  }>(jobs.migrationConnector.name, queueId);
  if (!job) throw new Error("Job not found");
  const deps = { db, boss, logger: createLogger("test", "silent") };
  const signal = new AbortController().signal;
  await connectorJobError(
    deps,
    { ...job, signal, data: { connectorId: id, step: 1, sourceRetries: 0 } },
    new SourceUnavailable(75),
  );
  const [deferred] = await db
    .select()
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, id));
  expect(deferred?.step).toBe(1);
  expect(deferred?.status).toBe("discovering");
  const queued = deferred?.queueJobId
    ? await boss.getJobById(jobs.migrationConnector.name, deferred.queueJobId)
    : null;
  expect(queued?.data).toMatchObject({
    connectorId: id,
    step: 1,
    sourceRetries: 1,
  });
  await connectorJobError(
    deps,
    { ...job, signal, data: { connectorId: id, step: 1, sourceRetries: 12 } },
    new SourceUnavailable(75),
  );
  expect(
    (
      await db
        .select()
        .from(migrationConnectors)
        .where(eq(migrationConnectors.id, id))
    )[0]?.status,
  ).toBe("failed");
});
