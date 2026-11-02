import type { Executor, MigrationConnector } from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { expect, it } from "vitest";
import { enqueueConnector } from "./store.ts";

/** Queues a step; the delay it asked for and what it saved. */
async function queued(
  phase: MigrationConnector["phase"],
  patch: Partial<MigrationConnector> = {},
  delaySeconds?: number,
) {
  let delay: number | undefined;
  let saved: Partial<MigrationConnector> = {};
  const boss = {
    send: (
      _name: string,
      _data: unknown,
      options?: { startAfter?: number },
    ) => {
      delay = options?.startAfter;
      return Promise.resolve("job-1");
    },
  } as unknown as JobQueue;
  const tx = {
    update: () => ({
      set: (values: Partial<MigrationConnector>) => {
        saved = values;
        return { where: () => Promise.resolve() };
      },
    }),
  } as unknown as Executor;
  const item = {
    id: "c1",
    workspaceId: "w1",
    step: 3,
    phase,
  } as MigrationConnector;
  await enqueueConnector({ tx, boss }, item, patch, delaySeconds);
  return { delay, saved };
}

it("paces steps that read the source, and runs the rest at once", async () => {
  expect((await queued("discover")).delay).toBe(1);
  expect((await queued("prepare", { phase: "discover" })).delay).toBe(1);
  expect((await queued("balances")).delay).toBe(0);
  expect((await queued("discover", { phase: "reconcile" })).delay).toBe(0);
  expect((await queued("finish", {}, 10)).delay).toBe(10);
});

it("clears a passing source error once a step moves on, unless it sets one", async () => {
  expect((await queued("discover")).saved).toMatchObject({
    error: null,
    step: 4,
  });
  expect(
    (await queued("prepare", { error: "Review the updated totals." })).saved,
  ).toMatchObject({ error: "Review the updated totals." });
});
