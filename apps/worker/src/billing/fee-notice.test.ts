import { createDb, member } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { mrrCompany } from "../test/mrr-company.ts";
import { collectMonthlyFees } from "./fees.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const at = (month: number, day: number, hour = 4) =>
  new Date(Date.UTC(2099, month - 1, day, hour));

/** A company whose March closed over $10k, so April is its first fee. */
async function owing(options: { card?: boolean } = {}) {
  const c = await mrrCompany(db, options);
  await c.read(at(1, 5), 12_000);
  await c.read(at(3, 20), 12_000);
  await c.read(at(4, 1), 12_000);
  return c;
}

it("emails the owner first, and charges a week later", async () => {
  const c = await owing();
  await c.collect(at(4, 1));
  const [email] = await c.deliver();
  expect(email?.template).toMatchObject({
    kind: "billing",
    notice: "upcoming",
    problem: null,
    amount: "$49.00",
    month: "April 2099",
    closedMonth: "March 2099",
    chargedOn: "8 April 2099",
  });
  expect((await c.charges())[0]?.noticedAt).toBeInstanceOf(Date);

  await c.collect(at(4, 7));
  expect(c.posts()).toBe(0);
  expect(await c.collect(at(4, 8))).toEqual({ charged: 1, failed: 0 });
  // One email ahead, one receipt.
  expect(
    (await c.emails()).map(
      ({ template }) => template.kind === "billing" && template.notice,
    ),
  ).toEqual(["upcoming", "charged"]);
});

it("never charges while the email isn't delivered, and sends it again", async () => {
  const c = await owing();
  await c.collect(at(4, 1));
  const down = () => Promise.reject(new Error("mail is down"));
  await expect(c.deliver(down)).rejects.toThrow("Email delivery failed");

  // The same day it isn't sent twice; the next day it is, with a new date.
  await c.collect(at(4, 1, 20));
  expect(await c.emails()).toHaveLength(1);
  await c.collect(at(4, 20));
  expect(c.posts()).toBe(0);
  const [again] = await c.deliver();
  expect(again?.template).toMatchObject({ chargedOn: "27 April 2099" });
  await c.collect(at(4, 26));
  expect(c.posts()).toBe(0);
  expect((await c.collect(at(4, 27))).charged).toBe(1);
});

it("never charges a workspace with nobody to email", async () => {
  const c = await owing();
  await db.delete(member).where(eq(member.organizationId, c.workspaceId));
  await c.collect(at(4, 1));
  await c.collect(at(4, 30));
  expect(await c.emails()).toEqual([]);
  expect(c.posts()).toBe(0);
});

it("never charges where no emails are sent from", async () => {
  const c = await owing();
  const { notify: _, ...silent } = c.deps;
  await collectMonthlyFees(silent, { now: at(4, 1) });
  await collectMonthlyFees(silent, { now: at(4, 30) });
  expect(c.posts()).toBe(0);
});

it("asks a workspace without a card for one, and waits for it", async () => {
  const c = await owing({ card: false });
  await c.collect(at(4, 1));
  const [email] = await c.deliver();
  expect(email?.template).toMatchObject({
    notice: "upcoming",
    problem: "card_needed",
  });
  await c.collect(at(4, 20));
  expect(c.posts()).toBe(0);
});

it("announces the first charge, not every month after it", async () => {
  const c = await owing();
  await c.collect(at(4, 1));
  await c.deliver();
  await c.collect(at(4, 8));
  await c.read(at(4, 30), 12_000);
  await c.read(at(5, 1), 12_000);
  expect((await c.collect(at(5, 1))).charged).toBe(1);

  // Back under in May, so June is free; over again, July is announced.
  await c.read(at(5, 20), 9_000);
  await c.read(at(6, 1), 9_000);
  await c.collect(at(6, 1));
  await c.read(at(6, 20), 12_000);
  await c.read(at(7, 1), 12_000);
  expect((await c.collect(at(7, 1))).charged).toBe(0);
  const notices = (await c.emails()).filter(
    ({ template }) =>
      template.kind === "billing" && template.notice === "upcoming",
  );
  expect(notices).toHaveLength(2);
  expect((await c.charges()).map(({ month }) => month)).toEqual([
    "2099-04",
    "2099-05",
    "2099-07",
  ]);
});
