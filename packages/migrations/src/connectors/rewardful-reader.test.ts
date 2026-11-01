import { describe, expect, it } from "vitest";
import { rewardfulAdapter } from "./provider-rewardful.ts";
import type { SourceProgram } from "./types.ts";

const request = (body: object) => () =>
  Promise.resolve({ body, headers: new Headers() });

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

it("reads a Rewardful payout email from the login email when it's the same", async () => {
  const page = await rewardfulAdapter.readPage({
    task: { resource: "affiliates", cursor: null },
    request: request({
      data: [
        {
          id: "a1",
          email: "sam@example.com",
          state: "active",
          campaign: { id: "c1" },
          paypal_email: null,
          paypal_email_confirmed_at: "2025-01-01T00:00:00Z",
        },
      ],
      pagination: { next_page: null },
    }),
  });
  expect(page.records[0]).toMatchObject({
    promoter: { payout: { method: "paypal", email: "sam@example.com" } },
  });
});
