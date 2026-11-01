import { createDb, migrationConnectors } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { SourceUnavailable } from "@dop/migrations/connectors";
import { createJobQueue, jobs } from "@dop/queue";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { seedProgram } from "../test/fixtures.ts";
import { connectorJobError } from "./connector-errors.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
const boss = createJobQueue(db);
beforeEach(() => resetDatabase(url));
afterAll(() => close());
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
  const job = {
    id: queueId,
    name: jobs.migrationConnector.name,
    retryCount: 0,
    retryLimit: 12,
    dueAt: new Date(),
  };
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
  const [queued] = deferred?.queueJobId
    ? await boss.findJobs(jobs.migrationConnector.name, {
        id: deferred.queueJobId,
      })
    : [];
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
