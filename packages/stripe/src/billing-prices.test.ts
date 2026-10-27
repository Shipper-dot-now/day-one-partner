import { describe, expect, it } from "vitest";
import { checkBillingPrice, moveSubscriptionPrice } from "./billing-prices.ts";
import { type FakeRequest, fakeStripe } from "./testing.ts";

const monthlyUsd = {
  id: "price_1",
  object: "price",
  active: true,
  currency: "usd",
  unit_amount: 4900,
  recurring: { interval: "month", interval_count: 1 },
};
const withPrice = (price: object) =>
  fakeStripe(() => ({ status: 200, body: { ...monthlyUsd, ...price } }))(
    "sk_test_1",
  );

describe("checkBillingPrice", () => {
  it("accepts an active monthly USD price for a flat plan", async () => {
    expect(
      await checkBillingPrice(withPrice({}), {
        priceId: "price_1",
        model: "flat",
      }),
    ).toBeNull();
  });

  it("names what's wrong with a price that can't carry the plan", async () => {
    const check = (
      price: object,
      model: "flat" | "percentage" | "monthly_fee" = "flat",
    ) => checkBillingPrice(withPrice(price), { priceId: "price_1", model });
    expect(await check({ active: false })).toBe("price_inactive");
    expect(
      await check({ recurring: { interval: "year", interval_count: 1 } }),
    ).toBe("price_not_monthly");
    expect(await check({ recurring: null })).toBe("price_not_monthly");
    expect(await check({ currency: "eur" })).toBe("price_not_usd");
    expect(await check({}, "percentage")).toBe("price_not_zero");
    expect(await check({ unit_amount: 0 }, "percentage")).toBeNull();
    expect(await check({}, "monthly_fee")).toBe("price_not_zero");
    expect(await check({ unit_amount: 0 }, "monthly_fee")).toBeNull();
  });

  it("says when the price doesn't exist", async () => {
    const stripe = fakeStripe(() => ({
      status: 404,
      body: {
        error: {
          type: "invalid_request_error",
          code: "resource_missing",
          message: "No such price: 'price_x'",
        },
      },
    }))("sk_test_1");
    expect(
      await checkBillingPrice(stripe, { priceId: "price_x", model: "flat" }),
    ).toBe("price_missing");
  });
});

describe("moveSubscriptionPrice", () => {
  const subscription = (priceId: string) => ({
    id: "sub_1",
    object: "subscription",
    items: {
      object: "list",
      data: [{ id: "si_1", price: { id: priceId } }],
    },
  });

  it("moves it from the next renewal, charging nothing now", async () => {
    const requests: FakeRequest[] = [];
    const stripe = fakeStripe((request) => {
      requests.push(request);
      return { status: 200, body: subscription("price_old") };
    })("sk_test_1");
    expect(
      await moveSubscriptionPrice(stripe, {
        subscriptionId: "sub_1",
        priceId: "price_new",
      }),
    ).toBe("moved");
    const update = requests.find((r) => r.method === "POST");
    expect(update?.path).toBe("/v1/subscriptions/sub_1");
    expect(update?.body.get("items[0][id]")).toBe("si_1");
    expect(update?.body.get("items[0][price]")).toBe("price_new");
    expect(update?.body.get("proration_behavior")).toBe("none");
  });

  it("leaves a subscription already on the price alone", async () => {
    let posted = false;
    const stripe = fakeStripe((request) => {
      if (request.method === "POST") posted = true;
      return { status: 200, body: subscription("price_new") };
    })("sk_test_1");
    expect(
      await moveSubscriptionPrice(stripe, {
        subscriptionId: "sub_1",
        priceId: "price_new",
      }),
    ).toBe("already_on_price");
    expect(posted).toBe(false);
  });
});
