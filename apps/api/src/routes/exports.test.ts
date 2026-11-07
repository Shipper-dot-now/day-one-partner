import { affiliateCommissionRules, affiliates, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AFFILIATE_COLUMNS } from "../exports/affiliates.ts";
import { COMMISSION_COLUMNS } from "../exports/commissions.ts";
import { CUSTOMER_COLUMNS } from "../exports/customers.ts";
import { EXPORT_PAGE_SIZE } from "../exports/stream.ts";
import { commissionCompany } from "../test/commission-company.ts";
import { seedCommission } from "../test/commissions.ts";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** RFC 4180 records, quotes and all, for checking what a file holds. */
function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let read = 0;
  // A field (quoted, with "" for a quote, or bare) and what ends it.
  const field = /("(?:[^"]|"")*"|[^,"\r\n]*)(,|\r\n)/gy;
  for (let match = field.exec(text); match; match = field.exec(text)) {
    const [whole, raw = "", end] = match;
    read += whole.length;
    record.push(
      raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw,
    );
    if (end === "\r\n") {
      records.push(record);
      record = [];
    }
  }
  // Every byte belongs to a record that ends with CRLF.
  expect(read).toBe(text.length);
  return records;
}

type Company = Awaited<ReturnType<typeof commissionCompany>>;

async function download(
  c: Pick<Company, "base" | "cookie">,
  kind: string,
  query = "",
) {
  const response = await t.app.request(
    `${c.base}/exports/${kind}.csv${query}`,
    asUser(c.cookie, "GET"),
  );
  return response;
}

/** The file's rows as objects keyed by the header row. */
async function rowsOf(response: Response) {
  expect(response.status).toBe(200);
  const [header = [], ...rows] = parseCsv(await response.text());
  return {
    header,
    rows: rows.map((row) =>
      Object.fromEntries(header.map((name, i) => [name, row[i] ?? ""])),
    ),
  };
}

async function firstAffiliate(workspaceId: string) {
  const [affiliate] = await t.deps.db
    .select()
    .from(affiliates)
    .where(eq(affiliates.workspaceId, workspaceId));
  if (!affiliate) throw new Error("no affiliate");
  return affiliate;
}

describe("affiliate export", () => {
  it("lists every affiliate with codes, custom rate and paying customers", async () => {
    const c = await commissionCompany(t);
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 500n,
      paidDaysAgo: 3,
    });
    const ada = await firstAffiliate(c.workspaceId);
    await t.deps.db.insert(affiliateCommissionRules).values({
      workspaceId: c.workspaceId,
      affiliateId: ada.id,
      commissionType: "percentage",
      commissionBasisPoints: 3050,
      commissionDuration: "lifetime",
    });

    const response = await download(c, "affiliates");
    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="affiliates-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    const { header, rows } = await rowsOf(response);
    expect(header).toEqual(AFFILIATE_COLUMNS);
    expect(rows).toEqual([
      expect.objectContaining({
        affiliate_id: ada.id,
        program_id: c.program.id,
        program_name: "Acme Partners",
        name: "Ada Lovelace",
        status: "approved",
        referral_codes: "ada-lovelace",
        custom_rate: "30.5% for life",
        paying_customers: "1",
      }),
    ]);
  });

  it("keeps names from breaking the file or running as formulas", async () => {
    const c = await commissionCompany(t);
    const mallory = await signUp(
      t.app,
      `${crypto.randomUUID()}@x.test`,
      '=HYPERLINK("http://evil.test","click"), "me"',
    );
    await t.app.request(
      `/v1/programs/${c.program.slug}/applications`,
      asUser(mallory, "POST", {}),
    );
    const text = await (await download(c, "affiliates")).text();
    expect(text).toContain(
      `"'=HYPERLINK(""http://evil.test"",""click""), ""me"""`,
    );
    const { rows } = await rowsOf(await download(c, "affiliates"));
    expect(rows.map((row) => row.name).sort()).toEqual([
      '\'=HYPERLINK("http://evil.test","click"), "me"',
      "Ada Lovelace",
    ]);
  });

  it("filters by program and application date, and refuses another workspace's program", async () => {
    const c = await commissionCompany(t);
    const other = await commissionCompany(t);
    const ada = await firstAffiliate(c.workspaceId);

    const mine = await rowsOf(
      await download(c, "affiliates", `?programId=${c.program.id}`),
    );
    expect(mine.rows.map((row) => row.affiliate_id)).toEqual([ada.id]);
    const foreign = await download(
      c,
      "affiliates",
      `?programId=${other.program.id}`,
    );
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual({ error: "program_not_found" });

    const day = ada.appliedAt.toISOString().slice(0, 10);
    const sameDay = await rowsOf(
      await download(c, "affiliates", `?from=${day}&to=${day}`),
    );
    expect(sameDay.rows).toHaveLength(1);
    const later = await rowsOf(
      await download(
        c,
        "affiliates",
        `?from=${new Date(Date.now() + 60_000).toISOString()}`,
      ),
    );
    expect(later.rows).toEqual([]);
  });
});

describe("commission export", () => {
  it("writes money as decimals and minor units, in the app's mode only", async () => {
    const c = await commissionCompany(t);
    const commission = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 1_234n,
      paidDaysAgo: 40,
      refunded: 234n,
    });
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 500n,
      paidDaysAgo: 400,
      currency: "JPY",
    });

    const response = await download(c, "commissions", "?from=2000-01-01");
    expect(response.headers.get("content-disposition")).toMatch(
      /filename="commissions-test-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const { header, rows } = await rowsOf(response);
    expect(header).toEqual(COMMISSION_COLUMNS);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      commission_id: commission.id,
      affiliate_name: "Ada Lovelace",
      program_name: "Acme Partners",
      stripe_customer_id: commission.stripeCustomerId,
      sale_amount: "61.70",
      sale_amount_minor: "6170",
      sale_currency: "USD",
      earned_amount: "12.34",
      earned_amount_minor: "1234",
      net_amount: "10.00",
      net_amount_minor: "1000",
      adjustments_total: "0.00",
      adjustments_total_minor: "0",
      commission_currency: "USD",
      status: "due",
      review: "clear",
      livemode: "false",
    });
    expect(rows[0]).toMatchObject({
      earned_amount: "500",
      earned_amount_minor: "500",
      commission_currency: "JPY",
    });

    const recent = await rowsOf(
      await download(
        c,
        "commissions",
        `?from=${new Date(Date.now() - 100 * 86_400_000).toISOString()}`,
      ),
    );
    expect(recent.rows.map((row) => row.commission_id)).toEqual([
      commission.id,
    ]);
  });

  it("lets members download, and nobody outside the workspace", async () => {
    const c = await commissionCompany(t);
    const memberCookie = await addMember(t, {
      workspaceId: c.workspaceId,
      email: `member-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    expect(
      (await download({ ...c, cookie: memberCookie }, "commissions")).status,
    ).toBe(200);
    const stranger = await signUp(t.app, `${crypto.randomUUID()}@x.test`);
    await createWorkspace(t.app, stranger, `ws-${crypto.randomUUID()}`);
    for (const kind of ["affiliates", "commissions", "customers"]) {
      const refused = await download({ ...c, cookie: stranger }, kind);
      expect([403, 404]).toContain(refused.status);
    }
  });
});

describe("customer export", () => {
  it("lists referred customers with their source, page after page", async () => {
    const c = await commissionCompany(t);
    const ada = await firstAffiliate(c.workspaceId);
    const total = EXPORT_PAGE_SIZE + 5;
    await t.deps.db.insert(referrals).values(
      Array.from({ length: total }, (_, i) => ({
        workspaceId: c.workspaceId,
        programId: c.program.id,
        affiliateId: ada.id,
        livemode: false,
        stripeCustomerId: `cus_${i}`,
        source: i === 0 ? ("manual" as const) : ("checkout" as const),
        referredAt: new Date(),
      })),
    );
    await t.deps.db.insert(referrals).values({
      workspaceId: c.workspaceId,
      programId: c.program.id,
      affiliateId: ada.id,
      livemode: true,
      stripeCustomerId: "cus_live",
      source: "import",
    });

    const { header, rows } = await rowsOf(await download(c, "customers"));
    expect(header).toEqual(CUSTOMER_COLUMNS);
    expect(rows).toHaveLength(total);
    expect(new Set(rows.map((row) => row.referral_id)).size).toBe(total);
    expect(rows[0]).toMatchObject({
      stripe_customer_id: "cus_0",
      source: "manual",
      affiliate_email: expect.stringMatching(/@x\.test$/),
      livemode: "false",
    });
    expect(rows.at(-1)?.stripe_customer_id).toBe(`cus_${total - 1}`);

    const limited = await rowsOf(await download(c, "customers", "?limit=3"));
    expect(limited.rows.map((row) => row.stripe_customer_id)).toEqual([
      "cus_0",
      "cus_1",
      "cus_2",
    ]);
  });

  it("says where a bad filter is", async () => {
    const c = await commissionCompany(t);
    const response = await download(c, "customers", "?from=yesterday&limit=0");
    expect(response.status).toBe(400);
    const body = (await response.json()) as { problems: string[] };
    expect(body).toMatchObject({ error: "invalid_request" });
    expect(body.problems).toEqual([
      expect.stringMatching(/^query\.from: /),
      expect.stringMatching(/^query\.limit: /),
    ]);
  });
});
