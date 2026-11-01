import type { Executor, MigrationConnector } from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { expect, it } from "vitest";
import { enqueueConnector } from "./store.ts";

/** The delay each queued step asked for. */
async function delayFor(
  phase: MigrationConnector["phase"],
  patch: Partial<MigrationConnector> = {},
  delaySeconds?: number,
) {
  const delays: (number | undefined)[] = [];
  const boss = {
    send: (
      _name: string,
      _data: unknown,
      options?: { startAfter?: number },
    ) => {
      delays.push(options?.startAfter);
      return Promise.resolve("job-1");
    },
  } as unknown as JobQueue;
  const tx = {
    update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
  } as unknown as Executor;
  const item = {
    id: "c1",
    workspaceId: "w1",
    step: 3,
    phase,
  } as MigrationConnector;
  await enqueueConnector({ tx, boss }, item, patch, delaySeconds);
  return delays[0];
}

it("paces steps that read the source, and runs the rest at once", async () => {
  expect(await delayFor("discover")).toBe(1);
  expect(await delayFor("prepare", { phase: "discover" })).toBe(1);
  expect(await delayFor("balances")).toBe(0);
  expect(await delayFor("discover", { phase: "reconcile" })).toBe(0);
  expect(await delayFor("finish", {}, 10)).toBe(10);
});
