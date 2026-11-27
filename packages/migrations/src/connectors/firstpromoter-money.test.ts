import { describe, expect, it } from "vitest";
import { firstpromoterAdapter } from "./provider-firstpromoter.ts";
import type { SourceRequest } from "./types.ts";

// Shaped like a real FirstPromoter account's responses (amounts in cents).

/** Answers each path with its rows and records every call. */
function api(pages: Record<string, unknown>) {
  const calls: { path: string; query?: Record<string, string | string[]> }[] =
    [];
  const request: SourceRequest = (path, query) => {
    calls.push({ path, ...(query && { query }) });
    const body = pages[path] ?? [];
    return Promise.resolve({ body, headers: new Headers() });
  };
  return { request, calls };
}

const commission = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  status: "approved",
  is_paid: false,
  amount: 3580,
  unit: "cash",
  sale_amount: 17900,
  original_sale_amount: 17900,
  original_sale_currency: "USD",
  created_at: "2026-10-25T22:01:18Z",
  event_id: "in_1",
  promoter_campaign: { campaign_id: 7630, promoter_id: 42 },
  referral: { id: 9 },
  ...overrides,
});

async function commissions(...rows: Record<string, unknown>[]) {
  const { request, calls } = api({ "/commissions": rows });
  const page = await firstpromoterAdapter.readPage({
    task: { resource: "commissions", cursor: null },
    request,
  });
  return { records: page.records, calls };
}

describe("FirstPromoter commissions", () => {
  it("reads an approved, unpaid commission as owed, in the sale's currency", async () => {
    const { records } = await commissions(commission());
    expect(records).toEqual([
      expect.objectContaining({
        kind: "commission",
        id: "1",
        programId: "7630",
        promoterId: "42",
        amount: "3580",
        currency: "USD",
        createdAt: "2026-10-25T22:01:18Z",
        status: "payable",
        issues: [],
      }),
    ]);
  });

  it.each([
    [{ status: "pending" }, "held"],
    [{ status: "pending", fraud_check: "no_suspicion" }, "held"],
    // Flagged ones wait in FirstPromoter's review queue: held here too.
    [{ status: "pending", fraud_check: "same_ip_suspicion" }, "held"],
    [{ status: "pending", is_self_referral: true }, "held"],
    [{ fraud_check: "ad_source" }, "payable"],
    [{ is_paid: true }, "paid"],
    [{ status: "denied" }, "excluded"],
    [{ unit: "free_months", amount: 3 }, "excluded"],
    [{ status: "something_new" }, "unknown"],
  ])("maps %j to %s", async (overrides, status) => {
    const { records } = await commissions(commission(overrides));
    expect(records[0]).toMatchObject({ status });
  });

  it("leaves the currency unknown when FirstPromoter converted the sale", async () => {
    const { records } = await commissions(
      commission({ sale_amount: 16500, original_sale_currency: "EUR" }),
    );
    expect(records[0]).toMatchObject({ currency: null, status: "payable" });
    expect(records[0]?.issues[0]).toContain("converted this sale");
  });

  it("reads custom commissions without a referral or event", async () => {
    const row = commission({ commission_type: "custom" });
    delete (row as Record<string, unknown>).referral;
    delete (row as Record<string, unknown>).event_id;
    const { records } = await commissions(row);
    expect(records[0]).toMatchObject({ customerId: null, paymentId: null });
  });

  it("reads oldest first, so new commissions can't shift pages", async () => {
    const { calls } = await commissions(commission());
    expect(calls[0]?.query).toMatchObject({ "sorting[created_at]": "asc" });
  });
});

describe("FirstPromoter payouts", () => {
  const payout = (id: number, status: string) => ({
    id,
    status,
    amount: 3580,
    unit: "cash",
    promoter: { id: 42 },
    campaign: { id: 7630 },
  });

  it("maps statuses, and looks up the commissions only of payouts on their way", async () => {
    const { request, calls } = api({
      "/payouts": [
        payout(1, "completed"),
        payout(2, "pending"),
        payout(3, "processing"),
        payout(4, "something_new"),
      ],
      "/commissions": [{ id: 77 }, { id: 78 }],
    });
    const page = await firstpromoterAdapter.readPage({
      task: { resource: "payouts", cursor: null },
      request,
    });
    expect(page.records).toEqual([
      expect.objectContaining({ id: "1", status: "paid", commissionIds: [] }),
      expect.objectContaining({ id: "2", status: "unpaid", commissionIds: [] }),
      expect.objectContaining({
        id: "3",
        status: "processing",
        commissionIds: ["77", "78"],
      }),
      expect.objectContaining({
        id: "4",
        status: "unknown",
        commissionIds: ["77", "78"],
      }),
    ]);
    expect(
      calls.filter((c) => c.path === "/commissions").map((c) => c.query),
    ).toEqual([
      { "filters[payout_id]": "3", page: "1", per_page: "100" },
      { "filters[payout_id]": "4", page: "1", per_page: "100" },
    ]);
  });
});

describe("FirstPromoter promoters", () => {
  const promoter = {
    id: 42,
    email: "partner@example.com",
    name: "Partner",
    balances: {
      current_balance: { cash: 9943 },
      camp_7630_current_balance: { cash: 9943 },
      // FirstPromoter's "Due": the part it would pay now.
      camp_7630_pending_balance: { cash: 9000 },
    },
    promoter_campaigns: [
      {
        id: 5,
        campaign_id: 7630,
        promoter_id: 42,
        state: "accepted",
        ref_token: "partner",
        rewards_for_promoters: [{ reward_id: 141902 }],
      },
    ],
  };

  async function read(
    resource: string,
    rows: Record<string, unknown>[] = [promoter],
  ) {
    const { request, calls } = api({ "/promoters": { data: rows } });
    const page = await firstpromoterAdapter.readPage({
      task: { resource, cursor: null },
      request,
    });
    return { records: page.records, calls };
  }

  it("keeps FirstPromoter's unpaid balance and each membership's rewards", async () => {
    const { records } = await read("promoters");
    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "configuration",
          id: "balance:42",
          original: {
            promoter_id: "42",
            current_balance: 9943,
            due_by_campaign: { "7630": 9000 },
          },
        }),
        expect.objectContaining({
          kind: "configuration",
          id: "membership:42:7630",
          programId: "7630",
          original: { promoter_id: "42", reward_ids: ["141902"] },
        }),
      ]),
    );
  });

  it("counts no current balance as owing nothing, and no balances as unknown", async () => {
    const paid = await read("promoters", [{ ...promoter, balances: {} }]);
    expect(paid.records[0]).toMatchObject({
      original: { current_balance: 0 },
    });
    const { balances: _, ...bare } = promoter;
    const unknown = await read("promoters", [bare]);
    expect(unknown.records[0]).toMatchObject({
      original: { current_balance: null },
    });
  });

  it("asks for archived promoters, which the list leaves out", async () => {
    expect(
      firstpromoterAdapter.initialTasks.map((task) => task.resource),
    ).toContain("archived_promoters");
    const { records, calls } = await read("archived_promoters", [
      { ...promoter, archived_at: "2026-01-01T00:00:00Z" },
    ]);
    expect(calls[0]).toMatchObject({
      path: "/promoters",
      query: { "filters[archived]": "true" },
    });
    expect(records).toContainEqual(
      expect.objectContaining({
        kind: "promoter",
        promoter: expect.objectContaining({ status: "suspended" }),
      }),
    );
  });
});

describe("FirstPromoter payout details and codes", () => {
  it("looks up payout methods only for promoters who've been paid", async () => {
    const { request } = api({
      "/payouts": [
        { id: 1, status: "completed", promoter: { id: 42 } },
        { id: 2, status: "completed", promoter: { id: 42 } },
      ],
    });
    const page = await firstpromoterAdapter.readPage({
      task: { resource: "payouts", cursor: null },
      request,
    });
    expect(page.tasks).toEqual([
      { resource: "payout_methods", parentId: "42", cursor: null },
    ]);
  });

  it("takes the selected PayPal or Wise method, never bank details", async () => {
    const methods = (rows: object[]) =>
      firstpromoterAdapter.readPage({
        task: { resource: "payout_methods", parentId: "42", cursor: null },
        request: api({ "/payout_methods": rows }).request,
      });
    const bank = { method: "bank", is_selected: true, details: { iban: "X" } };
    const paypal = {
      method: "paypal",
      is_selected: false,
      details: { paypal_email: "p@pay.example" },
    };
    expect((await methods([bank, paypal])).records).toEqual([
      expect.objectContaining({
        id: "payout-method:42",
        original: { method: "paypal", email: "p@pay.example" },
      }),
    ]);
    expect((await methods([bank])).records).toEqual([]);
  });

  it("keeps each membership's promo codes", async () => {
    const { request } = api({
      "/promoters": {
        data: [
          {
            id: 42,
            email: "p@example.com",
            name: "P",
            promoter_campaigns: [
              {
                id: 5,
                campaign_id: 7630,
                promoter_id: 42,
                state: "accepted",
                promo_codes: ["P20", "P20"],
              },
            ],
          },
        ],
      },
    });
    const page = await firstpromoterAdapter.readPage({
      task: { resource: "promoters", cursor: null },
      request,
    });
    expect(page.records.filter((r) => r.id.startsWith("discount:"))).toEqual([
      expect.objectContaining({
        id: "discount:42:P20",
        programId: "7630",
      }),
    ]);
  });
});
