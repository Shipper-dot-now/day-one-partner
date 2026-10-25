import { ledgerEntries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedCommission } from "../test/commissions.ts";
import { addMember, createTestApp, type TestApp } from "../test/harness.ts";
import {
  Batches,
  newBatch,
  payable,
  payoutCompany,
  refund,
  setProfile,
  totals,
} from "../test/payouts.ts";
import { asUser, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A commission past its 30-day hold, so it's due. */
const due = (workspaceId: string, amount: bigint, currency = "USD") =>
  seedCommission(t, { workspaceId, amount, paidDaysAgo: 40, currency });

describe("who can be paid", () => {
  it("lists what's due per promoter, leaving out pending and held money", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n);
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 500n,
      paidDaysAgo: 5,
    });
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 300n,
      paidDaysAgo: 40,
      review: "held",
    });
    const [row, ...rest] = await payable(c);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      affiliate: { name: "Ada Lovelace" },
      due: { amount: "980", currency: "USD" },
      inPayout: null,
      profile: null,
    });
  });

  it("pays nobody who hasn't said where to be paid", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n);
    const response = await c.request("/payout-batches", "POST");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "nothing_to_pay" });
  });
});

describe("a payout batch", () => {
  it("reserves what's due until it's marked paid, then takes it off the ledger", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n);
    await setProfile(t, c.ada);

    const batch = await newBatch(c);
    expect(batch).toMatchObject({
      status: "open",
      currencies: ["USD"],
      payouts: [
        {
          amount: { amount: "980", currency: "USD" },
          method: "paypal",
          recipientEmail: "ada@pay.test",
          recipientName: "Ada Lovelace",
          status: "pending",
        },
      ],
    });
    // Reserved, not yet paid: still owed, but can't go into another batch.
    expect((await payable(c))[0]?.inPayout).toEqual({
      amount: "980",
      currency: "USD",
    });
    expect((await c.request("/payout-batches", "POST")).status).toBe(409);
    expect((await totals(c))[0]).toMatchObject({ due: "980", paid: "0" });

    const paid = await c.request(
      `/payout-batches/${batch.id}/paid`,
      "POST",
      {},
    );
    expect(await paid.json()).toEqual({ paid: 1 });
    expect((await totals(c))[0]).toMatchObject({ due: "0", paid: "980" });
    expect(await payable(c)).toEqual([]);

    // Marking again changes nothing.
    const again = await c.request(
      `/payout-batches/${batch.id}/paid`,
      "POST",
      {},
    );
    expect(await again.json()).toEqual({ paid: 0 });
    const entries = await t.deps.db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.kind, "payout"));
    expect(entries.map((e) => e.amount)).toEqual([-980n]);

    const listed = await parsed(await c.request("/payout-batches"), Batches);
    expect(listed.batches[0]?.status).toBe("done");
  });

  it("takes a refund after a payout off the next payout", async () => {
    const c = await payoutCompany(t);
    const first = await due(c.workspaceId, 980n);
    await setProfile(t, c.ada);
    const batch = await newBatch(c);
    await c.request(`/payout-batches/${batch.id}/paid`, "POST", {});

    await refund(t, first, 980n);
    expect((await totals(c))[0]).toMatchObject({ due: "-980", paid: "980" });
    expect(await payable(c)).toEqual([]);

    await due(c.workspaceId, 1_500n);
    const next = await newBatch(c);
    expect(next.payouts[0]?.amount).toEqual({ amount: "520", currency: "USD" });
  });

  it("makes a cancelled payout's money payable again", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n);
    await setProfile(t, c.ada);
    const batch = await newBatch(c);
    const payoutId = batch.payouts[0]?.id;

    const cancel = () => c.request(`/payouts/${payoutId}/cancel`, "POST");
    expect((await cancel()).status).toBe(204);
    expect((await cancel()).status).toBe(409);
    expect((await payable(c))[0]?.inPayout).toBeNull();
    expect((await newBatch(c)).payouts).toHaveLength(1);
  });

  it("pays each currency separately", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n);
    await due(c.workspaceId, 7_000n, "EUR");
    await setProfile(t, c.ada);
    const batch = await newBatch(c);
    expect(batch.currencies).toEqual(["EUR", "USD"]);
    expect(batch.payouts.map((p) => p.amount)).toEqual([
      { amount: "7000", currency: "EUR" },
      { amount: "980", currency: "USD" },
    ]);
  });

  it("never reserves the same money twice when two batches start at once", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n);
    await setProfile(t, c.ada);
    const responses = await Promise.all([
      c.request("/payout-batches", "POST"),
      c.request("/payout-batches", "POST"),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
  });
});

describe("returned payouts", () => {
  it("makes a paid payout that came back owed again, once", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n);
    await setProfile(t, c.ada);
    const batch = await newBatch(c);
    const [payout] = batch.payouts;
    if (!payout) throw new Error("no payout");
    const back = () => c.request(`/payouts/${payout.id}/returned`, "POST", {});

    expect((await back()).status).toBe(409); // not paid yet
    await c.request(`/payout-batches/${batch.id}/paid`, "POST", {});
    expect((await back()).status).toBe(204);
    expect((await back()).status).toBe(409); // already returned

    const again = await newBatch(c);
    expect(again.payouts.map((p) => p.amount)).toEqual([
      { amount: "980", currency: "USD" },
    ]);
  });
});

describe("export files", () => {
  it("downloads each format for one currency", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 12_345n);
    await setProfile(t, c.ada);
    const batch = await newBatch(c);
    const file = (format: string, currency = "USD") =>
      c.request(
        `/payout-batches/${batch.id}/files/${format}?currency=${currency}`,
      );

    const csv = await file("csv");
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("content-disposition")).toMatch(
      /^attachment; filename="payouts-\d{4}-\d{2}-\d{2}-USD\.csv"$/,
    );
    expect(await csv.text()).toContain(
      "Ada Lovelace,ada@pay.test,PayPal,123.45,USD,",
    );
    expect(await (await file("paypal")).text()).toMatch(
      /^ada@pay\.test,123\.45,USD,,Affiliate commissions from ws-[^,]+,PAYPAL\r\n$/,
    );
    expect(await (await file("wise")).text()).toBe(
      "Name,recipientEmail,sourceCurrency,targetCurrency,amountCurrency,Amount\r\n",
    );
    expect((await file("csv", "EUR")).status).toBe(404);
  });

  it("leaves paid promoters out of the files that send money", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 12_345n);
    await setProfile(t, c.ada);
    const batch = await newBatch(c);
    const paid = await c.request(
      `/payout-batches/${batch.id}/paid`,
      "POST",
      {},
    );
    expect(paid.ok).toBe(true);
    const file = (format: string) =>
      c.request(`/payout-batches/${batch.id}/files/${format}?currency=USD`);

    expect((await file("paypal")).status).toBe(404);
    expect(await (await file("csv")).text()).toContain(
      "Ada Lovelace,ada@pay.test,PayPal,123.45,USD,",
    );
  });

  it("is for owners and admins only", async () => {
    const c = await payoutCompany(t);
    await due(c.workspaceId, 980n);
    await setProfile(t, c.ada);
    const batch = await newBatch(c);
    const member = await addMember(t, {
      workspaceId: c.workspaceId,
      email: `member-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    const asMember = (path: string, method = "GET") =>
      t.app.request(
        `${c.base}${path}`,
        asUser(member, method, method === "GET" ? undefined : {}),
      );
    expect((await asMember("/payout-batches")).status).toBe(200);
    expect(
      (await asMember(`/payout-batches/${batch.id}/files/csv?currency=USD`))
        .status,
    ).toBe(403);
    expect(
      (await asMember(`/payout-batches/${batch.id}/paid`, "POST")).status,
    ).toBe(403);
    expect((await asMember("/payout-batches", "POST")).status).toBe(403);
  });
});
