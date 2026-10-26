import { createDb, lockWorkspaceMoney } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { afterAll, beforeEach, expect, inject, it } from "vitest";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 4 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** Takes a workspace's money lock and holds it until released. */
async function hold(workspaceId: string) {
  const locked = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const done = db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, workspaceId);
    locked.resolve();
    await release.promise;
  });
  await locked.promise;
  return {
    release: async () => {
      release.resolve();
      await done;
    },
  };
}

it.each(["the first time", "afterwards"])(
  "queues one workspace's money changes %s",
  async (when) => {
    const { workspaceId } = await seedWorkspace(db);
    if (when === "afterwards") {
      await db.transaction((tx) => lockWorkspaceMoney(tx, workspaceId));
    }
    const first = await hold(workspaceId);
    let secondDone = false;
    const second = db.transaction(async (tx) => {
      await lockWorkspaceMoney(tx, workspaceId);
      secondDone = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(secondDone).toBe(false);
    await first.release();
    await second;
    expect(secondDone).toBe(true);
  },
);

it("lets other workspaces carry on", async () => {
  const busy = await seedWorkspace(db);
  const other = await seedWorkspace(db);
  const first = await hold(busy.workspaceId);
  await db.transaction((tx) => lockWorkspaceMoney(tx, other.workspaceId));
  await first.release();
});

it("can be taken twice in one transaction", async () => {
  const { workspaceId } = await seedWorkspace(db);
  await db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, workspaceId);
    await lockWorkspaceMoney(tx, workspaceId);
  });
});
