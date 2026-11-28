import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import {
  newBatch,
  payable,
  payoutCompany,
  setProfile,
} from "../test/payouts.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A commission past its 30-day hold, so it's due. */
const due = (workspaceId: string, amount: bigint, currency = "USD") =>
  seedCommission(t, { workspaceId, amount, paidDaysAgo: 40, currency });

describe("a program's minimum payout", () => {
  /** Sets the company's one program's minimum payout. */
  async function setMinimum(
    c: Awaited<ReturnType<typeof payoutCompany>>,
    minimumPayout: { amount: string; currency: string } | null,
  ) {
    const { programs } = (await (await c.request("/programs")).json()) as {
      programs: { id: string }[];
    };
    const response = await c.request(`/programs/${programs[0]?.id}`, "PATCH", {
      minimumPayout,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ minimumPayout });
  }

  it("holds back an affiliate owed less, until they reach it", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n);
    await setProfile(t, c.ada);
    await setMinimum(c, { amount: "5000", currency: "USD" });

    expect(await payable(c)).toMatchObject([
      {
        due: { amount: "980", currency: "USD" },
        belowMinimum: { amount: "5000", currency: "USD" },
      },
    ]);
    const held = await c.request("/payout-batches", "POST");
    expect(held.status).toBe(409);
    expect(await held.json()).toEqual({ error: "nothing_to_pay" });

    await due(c.workspaceId, 4020n);
    expect(await payable(c)).toMatchObject([{ belowMinimum: null }]);
    expect(await newBatch(c)).toMatchObject({
      payouts: [{ amount: { amount: "5000", currency: "USD" } }],
    });
  });

  it("doesn't apply to a balance in another currency, or once removed", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n, "EUR");
    await setProfile(t, c.ada);
    await setMinimum(c, { amount: "5000", currency: "USD" });
    expect(await payable(c)).toMatchObject([{ belowMinimum: null }]);

    await setMinimum(c, { amount: "5000", currency: "EUR" });
    expect(await payable(c)).toMatchObject([
      { belowMinimum: { amount: "5000", currency: "EUR" } },
    ]);
    await setMinimum(c, null);
    expect(await payable(c)).toMatchObject([{ belowMinimum: null }]);
  });

  it("refuses a minimum that isn't a positive amount", async () => {
    const c = await payoutCompany(t);
    const { programs } = (await (await c.request("/programs")).json()) as {
      programs: { id: string }[];
    };
    for (const minimumPayout of [
      { amount: "0", currency: "USD" },
      { amount: "-100", currency: "USD" },
      { amount: "50.00", currency: "USD" },
      { amount: "5000", currency: "usd" },
    ]) {
      const response = await c.request(
        `/programs/${programs[0]?.id}`,
        "PATCH",
        { minimumPayout },
      );
      expect(response.status).toBe(400);
    }
  });
});

describe("a program's review limit", () => {
  it("is saved, read back and removed", async () => {
    const c = await payoutCompany(t);
    const { programs } = (await (await c.request("/programs")).json()) as {
      programs: { id: string; reviewAbove: unknown }[];
    };
    expect(programs[0]?.reviewAbove).toBeNull();
    const path = `/programs/${programs[0]?.id}`;
    const limit = { amount: "50000", currency: "USD" };
    const saved = await c.request(path, "PATCH", { reviewAbove: limit });
    expect(await saved.json()).toMatchObject({ reviewAbove: limit });
    const cleared = await c.request(path, "PATCH", { reviewAbove: null });
    expect(await cleared.json()).toMatchObject({ reviewAbove: null });
    const bad = await c.request(path, "PATCH", {
      reviewAbove: { amount: "0", currency: "USD" },
    });
    expect(bad.status).toBe(400);
  });
});
