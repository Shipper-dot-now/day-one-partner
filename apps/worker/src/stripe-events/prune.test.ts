import { createDb, ledgerEntries, providerEvents, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { seedProgram } from "../test/fixtures.ts";
import {
  PROVIDER_EVENT_RETENTION_DAYS,
  PRUNE_BATCH_SIZE,
  pruneProviderEvents,
  uuidV7Floor,
} from "./prune.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const NOW = new Date("2026-10-25T04:40:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

beforeEach(() => resetDatabase(url));
afterAll(() => close());

/** A UUIDv7 for a row stored at `at`, like the column's default makes. */
const idAt = (at: Date) =>
  uuidV7Floor(at).replace(/0{12}$/, crypto.randomUUID().slice(-12));

async function event(input: {
  storedDaysAgo: number;
  /** Days ago it was processed; null for not yet. Default: when stored. */
  processedDaysAgo?: number | null;
  heldDaysAgo?: number;
  provider?: "stripe" | "paddle";
}) {
  const stored = daysAgo(input.storedDaysAgo);
  let processed: Date | null = stored;
  if (input.processedDaysAgo === null) processed = null;
  else if (input.processedDaysAgo !== undefined)
    processed = daysAgo(input.processedDaysAgo);
  const [row] = await db
    .insert(providerEvents)
    .values({
      id: idAt(stored),
      provider: input.provider ?? "stripe",
      providerEventId: `evt_${crypto.randomUUID()}`,
      livemode: false,
      type: "invoice.paid",
      payload: { data: { object: { customer: "cus_1" } } },
      receivedAt: stored,
      processedAt: processed,
      heldAt:
        input.heldDaysAgo === undefined ? null : daysAgo(input.heldDaysAgo),
    })
    .returning();
  if (!row) throw new Error("no event row");
  return row;
}

const remaining = async () =>
  (await db.select({ id: providerEvents.id }).from(providerEvents)).map(
    (row) => row.id,
  );

describe("pruneProviderEvents", () => {
  it("deletes processed events past the retention and keeps the rest", async () => {
    const old = await event({
      storedDaysAgo: PROVIDER_EVENT_RETENTION_DAYS + 5,
    });
    const paddle = await event({
      storedDaysAgo: PROVIDER_EVENT_RETENTION_DAYS + 40,
      provider: "paddle",
    });
    const recent = await event({ storedDaysAgo: 100 });
    const failing = await event({
      storedDaysAgo: PROVIDER_EVENT_RETENTION_DAYS + 5,
      processedDaysAgo: null,
    });
    const waiting = await event({
      storedDaysAgo: PROVIDER_EVENT_RETENTION_DAYS + 5,
      processedDaysAgo: null,
      heldDaysAgo: PROVIDER_EVENT_RETENTION_DAYS + 5,
    });

    expect(await pruneProviderEvents(db, NOW)).toEqual({
      deleted: 2,
      more: false,
    });
    expect((await remaining()).sort()).toEqual(
      [recent.id, failing.id, waiting.id].sort(),
    );
    expect(await remaining()).not.toContain(old.id);
    expect(await remaining()).not.toContain(paddle.id);
  });

  it("counts a held event's age from when it was processed", async () => {
    const resumed = await event({
      storedDaysAgo: 300,
      heldDaysAgo: 300,
      processedDaysAgo: 10,
    });
    expect(await pruneProviderEvents(db, NOW)).toMatchObject({ deleted: 0 });
    expect(await remaining()).toEqual([resumed.id]);
  });

  it("keeps events a ledger entry or a referral points at", async () => {
    const { workspaceId, program, affiliate } = await seedProgram(db);
    const audited = await event({ storedDaysAgo: 400 });
    const credited = await event({ storedDaysAgo: 400 });
    const plain = await event({ storedDaysAgo: 400 });
    await db.insert(ledgerEntries).values({
      workspaceId,
      affiliateId: affiliate.id,
      livemode: false,
      kind: "opening_balance",
      amount: 100n,
      currency: "usd",
      idempotencyKey: "opening-1",
      providerEventId: audited.id,
    });
    await db.insert(referrals).values({
      workspaceId,
      programId: program.id,
      affiliateId: affiliate.id,
      livemode: false,
      provider: "stripe",
      source: "checkout",
      stripeCustomerId: "cus_1",
      referredAt: daysAgo(400),
      providerEventId: credited.id,
    });

    expect(await pruneProviderEvents(db, NOW)).toMatchObject({ deleted: 1 });
    expect((await remaining()).sort()).toEqual(
      [audited.id, credited.id].sort(),
    );
    expect(await remaining()).not.toContain(plain.id);
  });

  it("works through a backlog in batches", async () => {
    const stored = daysAgo(PROVIDER_EVENT_RETENTION_DAYS + 20);
    await db.insert(providerEvents).values(
      Array.from({ length: PRUNE_BATCH_SIZE + 25 }, () => ({
        id: idAt(stored),
        provider: "stripe" as const,
        providerEventId: `evt_${crypto.randomUUID()}`,
        livemode: false,
        type: "charge.succeeded",
        payload: {},
        receivedAt: stored,
        processedAt: stored,
      })),
    );
    expect(await pruneProviderEvents(db, NOW)).toEqual({
      deleted: PRUNE_BATCH_SIZE + 25,
      more: false,
    });
    expect(await remaining()).toEqual([]);
  });

  it("builds a UUIDv7 floor that sorts by time", () => {
    const earlier = uuidV7Floor(daysAgo(2));
    const later = uuidV7Floor(daysAgo(1));
    expect(earlier < later).toBe(true);
    expect(earlier).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7000-8000-000000000000$/);
  });
});
