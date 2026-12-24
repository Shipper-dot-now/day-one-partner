import { createDb, ledgerEntries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { allCommissions, ledgerOf, netOf } from "../test/commission-harness.ts";
import {
  deliverProvider,
  paddleAdjustment,
  paddleTransaction,
  seedProviderProgram,
} from "../test/provider-harness.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

async function sale() {
  const { click } = await seedProviderProgram(db, "paddle");
  await deliverProvider(db, {
    provider: "paddle",
    type: "transaction.completed",
    data: paddleTransaction({ custom_data: { dop_referral: click.id } }),
  });
  const [row] = await allCommissions(db);
  if (!row) throw new Error("Missing sale");
  return row.id;
}
function move(id: string, status = "approved", day = "ABCDR".indexOf(id) + 1) {
  const action = ["C", "D"].includes(id) ? "chargeback_reverse" : "chargeback";
  return deliverProvider(db, {
    provider: "paddle",
    type: "adjustment.created",
    occurredAt: `2026-11-0${day}T00:00:00Z`,
    data: paddleAdjustment({
      id,
      action: id === "R" ? "refund" : action,
      status,
      totals: {
        total: ["B", "D"].includes(id) ? "6000" : "3000",
        currency_code: "EUR",
      },
    }),
  });
}

it.each(["ABC", "ACB", "BAC", "BCA", "CAB", "CBA"])(
  "uses a single reversal once in delivery order %s",
  async (order) => {
    const id = await sale();
    for (const step of order) await move(step);
    expect(await netOf(db, id)).toBe(1000n);
    const before = await ledgerOf(db, id);
    await move("C");
    await move("A", "approved", 6);
    expect(await ledgerOf(db, id)).toEqual(before);
    const entries = await db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.commissionId, id));
    expect(
      entries
        .filter((e) => e.stripeObjectId === "B")
        .reduce((total, e) => total + (e.stripeAmount ?? 0n), 0n),
    ).toBe(6000n);
    await move("R");
    expect(await netOf(db, id)).toBe(500n);
    await move("D");
    await move("D");
    expect(await netOf(db, id)).toBe(1500n);
  },
);

it("counts the reversed status and its companion reversal only once", async () => {
  const id = await sale();
  await move("A");
  await move("B");
  await move("C");
  await move("B", "reversed", 5);
  await move("B");
  expect(await netOf(db, id)).toBe(1500n);
});

it("replays disputes stored before the sale without a second debit", async () => {
  const { click } = await seedProviderProgram(db, "paddle");
  for (const step of "CAB") await move(step);
  await deliverProvider(db, {
    provider: "paddle",
    type: "transaction.completed",
    data: paddleTransaction({ custom_data: { dop_referral: click.id } }),
  });
  const [row] = await allCommissions(db);
  if (!row) throw new Error("Missing sale");
  expect(await netOf(db, row.id)).toBe(1000n);
  expect(await ledgerOf(db, row.id)).toHaveLength(4);
});

it.each(["zax", "xaz"])(
  "preserves submillisecond chargeback order in delivery order %s",
  async (order) => {
    const id = await sale();
    if (order === "xaz") await move("R");
    for (const step of order) {
      const digits = { z: "123101", a: "123900", x: "124001" }[step];
      await deliverProvider(db, {
        provider: "paddle",
        type: "adjustment.created",
        occurredAt: `2026-11-01T10:00:00.${digits}Z`,
        data: paddleAdjustment({
          id: step,
          action: step === "x" ? "chargeback_reverse" : "chargeback",
          totals: {
            total: step === "a" ? "6701" : "3101",
            currency_code: "EUR",
          },
        }),
      });
    }
    expect(await netOf(db, id)).toBe(order === "xaz" ? 383n : 883n);
  },
);

it.each(["CB", "BC"])(
  "never uses a reversal for a later debit in order %s",
  async (order) => {
    const id = await sale();
    for (const step of order)
      await move(step, "approved", step === "C" ? 2 : 3);
    expect(await netOf(db, id)).toBe(1000n);
    await move("A", "approved", 1);
    expect(await netOf(db, id)).toBe(1000n);
  },
);
