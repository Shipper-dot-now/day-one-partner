import { describe, expect, it } from "vitest";
import { firstpromoterAdapter } from "./provider-firstpromoter.ts";
import { rewardfulAdapter } from "./provider-rewardful.ts";
import { toltAdapter } from "./provider-tolt.ts";
import { SourceUnavailable, sourceRequest } from "./transport.ts";
import type { SourceProgram } from "./types.ts";

const request = (body: object) => () =>
  Promise.resolve({ body, headers: new Headers() });
it("uses source-specific authentication without following redirects", async () => {
  for (const source of ["rewardful", "firstpromoter", "tolt", "dub"] as const) {
    const calls: Request[] = [];
    const read = sourceRequest({
      source,
      credentials: { apiKey: "private-test-key", accountId: "company-1" },
      signal: new AbortController().signal,
      fetch: (url, init) => {
        calls.push(new Request(url, init));
        return Promise.resolve(Response.json({ data: [] }));
      },
    });
    await read("/customers");
    expect(calls[0]?.redirect).toBe("error");
    expect(calls[0]?.headers.get("authorization")).toBe(
      source === "rewardful"
        ? `Basic ${Buffer.from("private-test-key:").toString("base64")}`
        : "Bearer private-test-key",
    );
    if (source === "firstpromoter")
      expect(calls[0]?.headers.get("ACCOUNT-ID")).toBe("company-1");
    await expect(read("https://untrusted.example/steal")).rejects.toThrow(
      "invalid endpoint",
    );
  }
});
it("honors rate-limit delay and never exposes the provider response", async () => {
  const read = sourceRequest({
    source: "rewardful",
    credentials: { apiKey: "secret" },
    signal: new AbortController().signal,
    fetch: () =>
      Promise.resolve(
        new Response("secret provider detail", {
          status: 429,
          headers: { "retry-after": "75" },
        }),
      ),
  });
  await expect(read("/affiliates")).rejects.toMatchObject({ retryAfter: 75 });
  await expect(read("/affiliates")).rejects.toBeInstanceOf(SourceUnavailable);
});
it("copies Rewardful terms while requiring its undocumented attribution setting", async () => {
  const page = await rewardfulAdapter.readPage({
    task: { resource: "campaigns", cursor: null },
    request: request({
      data: [
        {
          id: "campaign-1",
          name: "Partners",
          url: "https://merchant.example",
          reward_type: "percent",
          commission_percent: 30,
          max_commissions: null,
          max_commission_period_months: null,
          days_before_referrals_expire: 60,
          days_until_commissions_are_due: 30,
          parameter_type: "query",
        },
      ],
      pagination: { next_page: 2 },
    }),
  });
  expect(page.next?.cursor).toBe("2");
  expect(page.records[0]).toMatchObject({
    kind: "program",
    rule: {
      basisPoints: 3000,
      duration: "lifetime",
      holdDays: 30,
      cookieDays: 60,
      attribution: null,
    },
  });
});
it("preserves FirstPromoter enrollments and never mistakes the referrer's customer ID", async () => {
  const page = await firstpromoterAdapter.readPage({
    task: { resource: "promoters", cursor: null },
    request: request({
      data: [
        {
          id: 1,
          name: "Ada",
          email: "ada@example.test",
          cust_id: "cus_referrer",
          promoter_campaigns: [
            {
              id: 4,
              campaign_id: 2,
              promoter_id: 1,
              state: "accepted",
              ref_link: "https://merchant.example/?fpr=ada",
              campaign: { id: 2, name: "Main" },
            },
            {
              id: 5,
              campaign_id: 3,
              promoter_id: 1,
              state: "pending",
              ref_token: "ada-vip",
            },
          ],
        },
      ],
    }),
  });
  const promoters = page.records.filter((r) => r.kind === "promoter");
  expect(promoters).toHaveLength(2);
  expect(promoters[0]).toMatchObject({
    id: "1",
    programId: "2",
    promoter: { status: "approved", codes: ["ada"] },
  });
  expect(promoters[1]).toMatchObject({
    id: "1",
    programId: "3",
    promoter: { status: "pending", codes: ["ada-vip"] },
  });
});
it("does not treat a Tolt internal cus_ record ID as a Stripe customer ID", async () => {
  const page = await toltAdapter.readPage({
    task: { resource: "customers", cursor: null },
    request: request({
      data: [
        {
          id: "cus_ToltInternal",
          customer_id: "merchant-user-42",
          email: null,
          name: null,
          status: "active",
          partner_id: "partner-1",
          program_id: "program-1",
          link_id: null,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      has_more: false,
      next_cursor: null,
    }),
  });
  expect(page.records[0]).toMatchObject({
    kind: "customer",
    profile: { stripeCustomerId: null, uid: "merchant-user-42" },
  });
});
it("keeps commissions reserved by a Tolt payout out of payable imports", async () => {
  const page = await toltAdapter.readPage({
    task: { resource: "commissions", cursor: null },
    request: request({
      data: [
        {
          id: "c1",
          amount: "9007199254740993",
          currency: "usd",
          status: "approved",
          partner_id: "p1",
          customer_id: "r1",
          program_id: "g1",
          transaction_id: "t1",
          payout_id: "payout1",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      has_more: false,
      next_cursor: null,
    }),
  });
  expect(page.records[0]).toMatchObject({
    amount: "9007199254740993",
    status: "unknown",
    currency: "USD",
  });
});

it("preserves invalid FirstPromoter commission rows for review instead of aborting a page", async () => {
  const page = await firstpromoterAdapter.readPage({
    task: { resource: "commissions", cursor: null },
    request: request([{ id: "broken", amount: "unreadable" }]),
  });
  expect(page.records[0]).toMatchObject({
    kind: "configuration",
    original: { id: "broken", amount: "unreadable" },
  });
  expect(page.records[0]?.issues).toHaveLength(1);
});
it("treats unrecognized Rewardful payout states as unsafe for opening balances", async () => {
  const page = await rewardfulAdapter.readPage({
    task: { resource: "payouts", cursor: null },
    request: request({
      data: [
        {
          id: "payout1",
          state: "new-provider-status",
          paid_at: null,
          affiliate: { id: "affiliate1" },
          commissions: [{ id: "commission1" }],
        },
      ],
      pagination: { next_page: null },
    }),
  });
  expect(page.records[0]).toMatchObject({
    kind: "payout",
    status: "unknown",
    commissionIds: ["commission1"],
  });
});

describe("Rewardful commission caps", () => {
  const read = async (caps: Record<string, number | null>) => {
    const page = await rewardfulAdapter.readPage({
      task: { resource: "campaigns", cursor: null },
      request: request({
        data: [
          {
            id: "campaign-1",
            name: "Partners",
            url: "https://merchant.example",
            reward_type: "percent",
            commission_percent: 40,
            days_before_referrals_expire: 30,
            days_until_commissions_are_due: 30,
            parameter_type: "query",
            ...caps,
          },
        ],
        pagination: { next_page: null },
      }),
    });
    return page.records[0] as SourceProgram;
  };

  it("reads 12 payments within 12 months as 12 months: the cap never binds first", async () => {
    const program = await read({
      max_commissions: 12,
      max_commission_period_months: 12,
    });
    expect(program.rule).toMatchObject({ duration: "months", months: 12 });
    expect(program.issues.join(" ")).not.toContain("limits the number");
  });

  it.each([
    [{ max_commissions: 6, max_commission_period_months: 12 }],
    [{ max_commissions: 12, max_commission_period_months: null }],
  ])(
    "asks for review when the payment cap can bind first: %j",
    async (caps) => {
      const program = await read(caps);
      expect(program.rule).toBeNull();
      expect(program.issues.join(" ")).toContain("limits the number");
    },
  );

  it("reads one payment as once, whatever the months", async () => {
    const program = await read({
      max_commissions: 1,
      max_commission_period_months: 12,
    });
    expect(program.rule).toMatchObject({ duration: "once" });
  });
});

it("asks Rewardful only for referrals that signed up or converted", async () => {
  const queries: unknown[] = [];
  await rewardfulAdapter.readPage({
    task: { resource: "referrals", cursor: null },
    request: (_path, query) => {
      queries.push(query);
      return Promise.resolve({
        body: { data: [], pagination: { next_page: null } },
        headers: new Headers(),
      });
    },
  });
  expect(queries[0]).toMatchObject({
    "conversion_state[]": ["lead", "conversion"],
  });
});
