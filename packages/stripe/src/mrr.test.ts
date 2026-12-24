import { describe, expect, it } from "vitest";
import { readMrr } from "./mrr.ts";
import { type FakeRequest, fakeStripe, stripeList } from "./testing.ts";

const now = new Date("2027-01-01T02:10:00Z");
const closedAt = new Date("2027-01-01T00:00:00Z");
const december = Date.UTC(2026, 11, 5) / 1000;

const item = (
  unit_amount: number | null,
  fields: Record<string, unknown> = {},
) => {
  const { interval = "month", count = 1, usage, ...rest } = fields;
  return {
    quantity: 1,
    discounts: [],
    price: {
      currency: "usd",
      unit_amount,
      recurring: { interval, interval_count: count, usage_type: usage },
    },
    ...rest,
  };
};
const subscription = (
  items: unknown[],
  fields: Record<string, unknown> = {},
) => ({
  id: `sub_${crypto.randomUUID()}`,
  created: december,
  pause_collection: null,
  discounts: [],
  items: { data: items },
  ...fields,
});

async function mrrOf(subscriptions: unknown[]) {
  const requests: FakeRequest[] = [];
  const stripe = fakeStripe((request) => {
    requests.push(request);
    if (request.path === "/v1/coupons/half")
      return { status: 200, body: { id: "half", percent_off: 50 } };
    if (request.path.startsWith("/v1/coupons/"))
      return {
        status: 404,
        body: { error: { type: "invalid_request_error" } },
      };
    return { status: 200, body: stripeList(subscriptions) };
  })("rk_test_company");
  return { ...(await readMrr(stripe, { closedAt, now })), requests };
}

describe("readMrr", () => {
  it("adds up active subscriptions per month, whatever their interval", async () => {
    const { current, requests } = await mrrOf([
      subscription([item(5_000, { quantity: 3 })]),
      subscription([item(120_000, { interval: "year" })]),
      subscription([item(30_000, { count: 3 })]),
      subscription([item(1_200, { interval: "week" })]),
    ]);
    expect(current).toEqual(
      new Map([["USD", 15_000n + 10_000n + 10_000n + 5_200n]]),
    );
    expect(requests[0]?.query.get("status")).toBe("active");
  });

  it("keeps currencies apart", async () => {
    const euros = item(2_000);
    euros.price.currency = "eur";
    const { current } = await mrrOf([
      subscription([item(1_000)]),
      subscription([euros]),
    ]);
    expect(current).toEqual(
      new Map([
        ["USD", 1_000n],
        ["EUR", 2_000n],
      ]),
    );
  });

  it("counts nothing for paused, metered or tiered ones", async () => {
    const { current } = await mrrOf([
      subscription([item(9_000)], { pause_collection: { behavior: "void" } }),
      subscription([item(9_000, { usage: "metered" })]),
      subscription([item(null)]),
    ]);
    expect(current).toEqual(new Map());
  });

  it("takes running discounts off, and leaves ended ones", async () => {
    const off = (coupon: unknown, end: number | null = null) => ({
      end,
      source: { coupon },
    });
    const { current } = await mrrOf([
      // 20% off, then $10 off the whole subscription.
      subscription([item(10_000)], {
        discounts: [
          off({ percent_off: 20 }),
          off({ amount_off: 1_000, currency: "usd" }),
        ],
      }),
      // On the item, by the coupon's id.
      subscription([item(10_000, { discounts: [off("half")] })]),
      // A coupon Stripe no longer has: counted as nothing.
      subscription([item(10_000, { discounts: [off("gone")] })]),
      subscription([item(10_000)], {
        discounts: [off({ percent_off: 100 }, december)],
      }),
    ]);
    expect(current).toEqual(new Map([["USD", 7_000n + 5_000n + 10_000n]]));
  });

  it("closes a month without the subscriptions started after it", async () => {
    const { current, closing } = await mrrOf([
      subscription([item(1_000)]),
      subscription([item(5_000)], { created: closedAt.getTime() / 1000 }),
    ]);
    expect(current.get("USD")).toBe(6_000n);
    expect(closing.get("USD")).toBe(1_000n);
  });
});
