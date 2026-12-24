import { createIpHasher } from "@dop/core";
import { createDb, providerEvents, stripeConnections } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import type { JobQueue } from "@dop/queue";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { EventHandler } from "./handlers.ts";
import { processStripeEvent } from "./process.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const logger = createLogger("worker", "silent");
const hashIp = createIpHasher("test-secret");
const NOW = new Date("2026-10-13T12:00:00Z");

const run = (eventId: string, handlers?: Record<string, EventHandler>) =>
  processStripeEvent(
    { db, logger, hashIp, now: () => NOW, ...(handlers ? { handlers } : {}) },
    eventId,
  );

beforeEach(() => resetDatabase(url));
afterAll(() => close());

async function connect(workspaceId: string, stripeAccountId = "acct_1") {
  await db.insert(stripeConnections).values({
    workspaceId,
    stripeAccountId,
    livemode: false,
    accessTokenCiphertext: "v1.x.x.x",
    accessTokenExpiresAt: NOW,
    refreshTokenCiphertext: "v1.x.x.x",
  });
}

async function storeEvent(type: string, account: string | null = "acct_1") {
  const [row] = await db
    .insert(providerEvents)
    .values({
      provider: "stripe",
      providerEventId: `evt_${crypto.randomUUID()}`,
      providerAccountId: account,
      livemode: false,
      type,
      payload: { type, data: { object: { id: "obj_1", customer: "cus_1" } } },
    })
    .returning();
  if (!row) throw new Error("no event row");
  return row;
}

const eventRow = async (id: string) =>
  (await db.select().from(providerEvents).where(eq(providerEvents.id, id)))[0];

describe("processStripeEvent", () => {
  it("revokes the connection when the account uninstalls the app", async () => {
    const { workspaceId } = await seedWorkspace(db);
    await connect(workspaceId);
    const event = await storeEvent("apps.install.deleted");

    expect(await run(event.id)).toBe("processed");

    const [connection] = await db.select().from(stripeConnections);
    expect(connection).toMatchObject({ status: "revoked", revokedAt: NOW });
    expect(await eventRow(event.id)).toMatchObject({
      processedAt: NOW,
      workspaceId,
    });
  });

  it("completes an uninstall even when a token was already refused", async () => {
    const { workspaceId } = await seedWorkspace(db);
    await connect(workspaceId);
    await db
      .update(stripeConnections)
      .set({
        status: "revoked",
        revokedAt: NOW,
        revocationReason: "token_rejected",
        accessTokenCiphertext: null,
        accessTokenExpiresAt: null,
        refreshTokenCiphertext: null,
      })
      .where(eq(stripeConnections.workspaceId, workspaceId));
    const event = await storeEvent("apps.install.deleted");
    expect(await run(event.id)).toBe("processed");
    expect(await eventRow(event.id)).toMatchObject({ processedAt: NOW });
  });

  it("also handles the legacy deauthorization event", async () => {
    const { workspaceId } = await seedWorkspace(db);
    await connect(workspaceId);
    await run((await storeEvent("account.application.deauthorized")).id);

    const [connection] = await db.select().from(stripeConnections);
    expect(connection?.status).toBe("revoked");
  });

  it("stores and completes event types it has no handler for", async () => {
    const { workspaceId } = await seedWorkspace(db);
    await connect(workspaceId);
    const event = await storeEvent("product.created");

    expect(await run(event.id)).toBe("processed");
    expect(await eventRow(event.id)).toMatchObject({
      processedAt: NOW,
      workspaceId,
    });
  });

  it("leaves events from unknown or platform accounts without a workspace", async () => {
    const event = await storeEvent("product.created", null);

    expect(await run(event.id)).toBe("processed");
    expect(await eventRow(event.id)).toMatchObject({ workspaceId: null });
  });

  it("does nothing the second time", async () => {
    const event = await storeEvent("product.created");
    await run(event.id);

    expect(await run(event.id)).toBe("already_processed");
  });

  it("reports a missing event instead of failing the job forever", async () => {
    expect(await run(crypto.randomUUID())).toBe("missing");
  });

  it("rolls back a failed handler and records why, for the retry", async () => {
    const event = await storeEvent("product.created");
    const failing = {
      "product.created": () =>
        Promise.reject(new Error("downstream unavailable")),
    };

    await expect(run(event.id, failing)).rejects.toThrow(
      "downstream unavailable",
    );

    expect(await eventRow(event.id)).toMatchObject({
      processedAt: null,
      lastError: "downstream unavailable",
    });
  });

  it("counts a failed event against its workspace, so Check my setup shows it", async () => {
    const { workspaceId } = await seedWorkspace(db);
    await connect(workspaceId);
    const event = await storeEvent("product.created");
    const failing = {
      "product.created": () => Promise.reject(new Error("unexpected shape")),
    };

    await expect(run(event.id, failing)).rejects.toThrow("unexpected shape");
    expect(await eventRow(event.id)).toMatchObject({
      processedAt: null,
      workspaceId,
    });
  });

  it("leaves a restricted-key connection alone when the app is uninstalled", async () => {
    const { workspaceId } = await seedWorkspace(db);
    await db.insert(stripeConnections).values({
      workspaceId,
      stripeAccountId: "acct_1",
      livemode: false,
      method: "restricted_key",
      apiKeyCiphertext: "v1.x.x.x",
    });
    const event = await storeEvent("apps.install.deleted");
    expect(await run(event.id)).toBe("processed");
    const [connection] = await db
      .select({ status: stripeConnections.status })
      .from(stripeConnections);
    expect(connection?.status).toBe("active");
  });

  it("asks for the workspace's usage to be measured again after a money event", async () => {
    const { workspaceId } = await seedWorkspace(db);
    await connect(workspaceId);
    const event = await storeEvent("invoice.paid");
    const sent: { name: string; data: unknown }[] = [];
    const boss = {
      send: (name: string, data: unknown) => {
        sent.push({ name, data });
        return Promise.resolve("job");
      },
    } as unknown as JobQueue;
    const outcome = await processStripeEvent(
      {
        db,
        logger,
        hashIp,
        now: () => NOW,
        boss,
        handlers: { "invoice.paid": () => Promise.resolve() },
      },
      event.id,
    );
    expect(outcome).toBe("processed");
    expect(sent).toEqual([{ name: "usage-recount", data: { workspaceId } }]);
  });

  it("keeps an account's events with the workspace that was connected when they arrived", async () => {
    const first = await seedWorkspace(db);
    const second = await seedWorkspace(db);
    await connect(first.workspaceId);
    const before = await storeEvent("invoice.paid");
    await db
      .update(stripeConnections)
      .set({
        status: "revoked",
        revocationReason: "disconnected",
        revokedAt: new Date(),
        accessTokenCiphertext: null,
        accessTokenExpiresAt: null,
        refreshTokenCiphertext: null,
      })
      .where(eq(stripeConnections.workspaceId, first.workspaceId));
    await connect(second.workspaceId);
    const after = await storeEvent("invoice.paid");
    const credited: (string | null)[] = [];
    const handlers: Record<string, EventHandler> = {
      "invoice.paid": ({ workspaceId }) => {
        credited.push(workspaceId);
        return Promise.resolve();
      },
    };

    await run(before.id, handlers);
    await run(after.id, handlers);

    // The first workspace disconnected, so its leftover event credits nothing.
    expect(credited).toEqual([null, second.workspaceId]);
    expect(await eventRow(before.id)).toMatchObject({
      workspaceId: first.workspaceId,
    });
    expect(await eventRow(after.id)).toMatchObject({
      workspaceId: second.workspaceId,
    });
  });
});

it("allows ledger references during processing while serializing duplicate jobs", async () => {
  const { workspaceId } = await seedWorkspace(db);
  await connect(workspaceId);
  const event = await storeEvent("invoice.paid");
  let calls = 0;
  const handlers = {
    "invoice.paid": async () => {
      calls++;
      // A concurrent replay needs the same key share lock as a ledger FK.
      const rows = await db
        .select({ id: providerEvents.id })
        .from(providerEvents)
        .where(eq(providerEvents.id, event.id))
        .for("key share", { noWait: true });
      expect(rows).toEqual([{ id: event.id }]);
    },
  };
  const outcomes = await Promise.all([
    run(event.id, handlers),
    run(event.id, handlers),
  ]);
  expect(outcomes.sort()).toEqual(["already_processed", "processed"]);
  expect(calls).toBe(1);
});
