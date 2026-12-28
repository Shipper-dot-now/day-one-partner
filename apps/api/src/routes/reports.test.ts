import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";
import { type ReportCompany, reportFixtures } from "../test/reports.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const { company, addClick, withActivity } = reportFixtures(() => t);

type Co = ReportCompany;

async function report(co: Co, query: string) {
  const res = await t.app.request(
    `/v1/workspaces/${co.workspaceId}/reports?from=2026-11-01&to=2026-11-30&${query}`,
    asUser(co.cookie, "GET"),
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

const usd = (amount: string) => [{ currency: "USD", amount }];

describe("GET /v1/workspaces/{id}/reports", () => {
  it("totals the range and the same days before it", async () => {
    const co = await withActivity();
    const { res, body } = await report(co, "by=affiliate");
    expect(res.status).toBe(200);
    expect(body.range).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
      tz: "UTC",
      days: 30,
    });
    expect(body.previousRange).toEqual({
      from: "2026-10-02",
      to: "2026-10-31",
    });
    expect(body.totals).toEqual({
      clicks: 3,
      referredCustomers: 2,
      payingCustomers: 1,
      conversionRate: 2 / 3,
      sales: usd("10000"),
      commissions: usd("1500"),
    });
    expect(body.previousTotals).toMatchObject({
      clicks: 1,
      referredCustomers: 0,
      sales: [],
    });
    expect(body.rows).toEqual([
      {
        key: co.affiliateId,
        label: "Ada Lovelace",
        ...(body.totals as object),
      },
    ]);
    expect(body.rowCount).toBe(1);
  });

  it("splits by where the clicks came from, following each customer's click", async () => {
    const co = await withActivity();
    const { body } = await report(co, "by=referrer");
    expect(body.rows).toEqual([
      expect.objectContaining({
        key: "news.example",
        label: "news.example",
        clicks: 2,
        referredCustomers: 1,
        payingCustomers: 1,
        commissions: usd("1500"),
      }),
      expect.objectContaining({
        key: null,
        label: "Direct or not recorded",
        clicks: 1,
        referredCustomers: 1,
        payingCustomers: 0,
      }),
    ]);
  });

  it("splits by landing page, without query string or www", async () => {
    const co = await withActivity();
    const { body } = await report(co, "by=landing_page");
    const rows = body.rows as { key: string | null; clicks: number }[];
    expect(rows.map((r) => [r.key, r.clicks])).toEqual([
      ["acme.example/pricing", 2],
      [null, 0],
      ["acme.example/", 1],
    ]);
  });

  it("names links by their code and sources in words, with no clicks by source", async () => {
    const co = await withActivity();
    const links = await report(co, "by=link");
    expect(links.body.rows).toEqual([
      expect.objectContaining({
        key: co.codeId,
        label: "ada-lovelace",
        clicks: 3,
      }),
      expect.objectContaining({ key: null, referredCustomers: 1 }),
    ]);
    const sources = await report(co, "by=source");
    expect(sources.body.rows).toEqual([
      expect.objectContaining({
        label: "Tracked link",
        clicks: null,
        conversionRate: null,
        payingCustomers: 1,
      }),
      expect.objectContaining({
        label: "Promotion code",
        referredCustomers: 1,
      }),
    ]);
  });

  it("counts days in the asked time zone", async () => {
    const co = await company();
    await addClick(co, { at: "2026-11-30T22:30:00Z" });
    const utc = await report(co, "by=program");
    expect(utc.body.totals).toMatchObject({ clicks: 1 });
    const addis = await report(co, "by=program&tz=Africa/Addis_Ababa");
    expect(addis.body.totals).toMatchObject({ clicks: 0 });
  });

  it("limits the rows but says how many there are", async () => {
    const co = await withActivity();
    const { body } = await report(co, "by=referrer&limit=1");
    expect(body.rows).toHaveLength(1);
    expect(body.rowCount).toBe(2);
  });

  it.each([
    ["from=2026-11-30&to=2026-11-01", "range_reversed"],
    ["from=2025-01-01&to=2026-11-30", "range_too_long"],
  ])("refuses %s", async (range, error) => {
    const co = await company();
    const res = await t.app.request(
      `/v1/workspaces/${co.workspaceId}/reports?${range}`,
      asUser(co.cookie, "GET"),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error });
  });

  it("refuses another workspace's program and outsiders", async () => {
    const co = await company();
    const other = await report(co, `programId=${crypto.randomUUID()}`);
    expect(other.res.status).toBe(404);
    const res = await t.app.request(
      `/v1/workspaces/${co.workspaceId}/reports`,
      asUser(co.affiliateCookie, "GET"),
    );
    expect(res.status).toBe(404);
  });
});

describe("GET /v1/workspaces/{id}/reports.csv", () => {
  it("downloads every row with money columns per currency", async () => {
    const co = await withActivity();
    const res = await t.app.request(
      `/v1/workspaces/${co.workspaceId}/reports.csv?from=2026-11-01&to=2026-11-30&by=referrer`,
      asUser(co.cookie, "GET"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toMatch(
      /^attachment; filename="report-referrer-test-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect((await res.text()).split("\r\n")).toEqual([
      "referrer,key,clicks,referred_customers,paying_customers,conversion_rate,sales_USD,sales_USD_minor,commissions_USD,commissions_USD_minor",
      "news.example,news.example,2,1,1,0.5000,100.00,10000,15.00,1500",
      "Direct or not recorded,,1,1,0,1.0000,0,0,0,0",
      "",
    ]);
  });
});
