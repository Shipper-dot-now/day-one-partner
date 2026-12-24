import {
  billingStarts,
  billingUsage,
  createDb,
  earlierWorkspaces,
  freeWorkspaces,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { mrrCompany } from "../test/mrr-company.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const at = (month: number, day: number, hour = 3) =>
  new Date(Date.UTC(2099, month - 1, day, hour));
const months = async (c: Awaited<ReturnType<typeof mrrCompany>>) =>
  (await c.charges()).map(({ month }) => month);

/** A company that joined in January under the limit, and grew over it. */
async function grownCompany(marchClose = 12_000) {
  const c = await mrrCompany(db, {});
  await c.read(at(1, 5), 8_000);
  await c.read(at(3, 20), 12_000);
  await c.collect(at(3, 20));
  expect(await months(c)).toEqual([]);
  await c.read(at(4, 1), marchClose);
  await c.collect(at(4, 1));
  return c;
}

describe("billing on MRR", () => {
  it("charges the month after MRR closes over the limit, not the one it passes it in", async () => {
    const c = await grownCompany();
    expect(await c.charges()).toMatchObject([
      { month: "2099-04", usage: 1_200_000n, amount: 4_900n },
    ]);
  });

  it("charges nothing when MRR is back under by the month's close", async () => {
    expect(await months(await grownCompany(9_000))).toEqual([]);
  });

  it("charges nothing at exactly the limit", async () => {
    expect(await months(await grownCompany(10_000))).toEqual([]);
  });

  it("is back to $0 the month after MRR drops under", async () => {
    const c = await grownCompany();
    await c.read(at(4, 30), 9_000);
    await c.read(at(5, 1), 9_000);
    await c.collect(at(5, 2));
    expect(await months(c)).toEqual(["2099-04"]);
  });

  it("keeps the close as read first, whatever happens later that month", async () => {
    const c = await grownCompany(9_000);
    await c.read(at(4, 2), 50_000);
    await c.collect(at(4, 2));
    expect(await months(c)).toEqual([]);
  });

  it("leaves a month free when its close couldn't be read", async () => {
    const c = await mrrCompany(db, {});
    await c.read(at(1, 5), 12_000);
    await c.read(at(3, 20), 12_000);
    // Stripe was away from the 1st to the 3rd.
    await c.read(at(4, 4), 12_000);
    await c.collect(at(4, 4));
    expect(await months(c)).toEqual([]);
  });

  it("counts only US dollars, showing the rest", async () => {
    const c = await mrrCompany(db, {});
    await c.read(at(1, 5), 50_000, "eur");
    const [usage] = await db.select().from(billingUsage);
    expect(usage).toMatchObject({
      basis: "mrr",
      amount: 0n,
      otherCurrencies: { EUR: "5000000" },
    });
  });

  it("reads nothing once Stripe is disconnected", async () => {
    const c = await mrrCompany(db, {});
    await db
      .delete(stripeConnections)
      .where(eq(stripeConnections.workspaceId, c.workspaceId));
    await c.read(at(1, 5), 50_000);
    expect(await db.select().from(billingUsage)).toEqual([]);
    expect(await db.select().from(billingStarts)).toEqual([]);
  });

  it("never charges a free workspace", async () => {
    const c = await mrrCompany(db, {});
    await db.insert(freeWorkspaces).values({ workspaceId: c.workspaceId });
    await c.read(at(1, 5), 50_000);
    await c.read(at(3, 20), 50_000);
    await c.read(at(4, 1), 50_000);
    await c.collect(at(4, 1));
    expect(await months(c)).toEqual([]);
  });
});

describe("a company over the limit when it joins", () => {
  async function bigCompany(sales: bigint) {
    const c = await mrrCompany(db, {});
    await c.read(at(1, 10), 50_000);
    await c.sale(at(1, 15), sales);
    await c.read(at(2, 1), 50_000);
    await c.collect(at(2, 1));
    return c;
  }

  it("pays nothing for a month that began in its first 30 days", async () => {
    const c = await bigCompany(2_000n);
    expect(await months(c)).toEqual([]);
    await c.read(at(2, 20), 50_000);
    await c.read(at(3, 1), 50_000);
    await c.collect(at(3, 1));
    expect(await months(c)).toEqual(["2099-03"]);
  });

  it("starts paying sooner once affiliates brought in its free $10,000", async () => {
    expect(await months(await bigCompany(10_000n))).toEqual([]);
    await resetDatabase(url);
    expect(await months(await bigCompany(10_001n))).toEqual(["2099-02"]);
  });
});

describe("a workspace from before MRR billing", () => {
  async function earlier(mrr: number, sales: bigint) {
    const c = await mrrCompany(db, { card: false });
    await db.insert(earlierWorkspaces).values({ workspaceId: c.workspaceId });
    await c.read(at(1, 5), mrr);
    await c.read(at(3, 20), mrr);
    await c.read(at(4, 1), mrr);
    await c.sale(at(4, 2), sales);
    await c.collect(at(4, 3));
    return months(c);
  }

  it("pays nothing over $10k MRR while its affiliates bring in $10,000 or less", async () => {
    expect(await earlier(50_000, 10_000n)).toEqual([]);
  });

  it("pays nothing under $10k MRR, whatever its affiliates bring in", async () => {
    expect(await earlier(9_000, 40_000n)).toEqual([]);
  });

  it("pays only when both are over", async () => {
    expect(await earlier(50_000, 10_001n)).toEqual(["2099-04"]);
  });
});
