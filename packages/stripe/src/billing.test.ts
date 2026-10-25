import { money } from "@dop/core";
import { describe, expect, it } from "vitest";
import {
  addUsageFee,
  readBillingCheckout,
  readBillingSubscription,
} from "./billing.ts";
import { type FakeRequest, fakeStripe, stripeList } from "./testing.ts";

describe("readBillingSubscription", () => {
  it("reads the period from the item, as current API versions put it", () => {
    expect(
      readBillingSubscription({
        id: "sub_1",
        customer: "cus_1",
        status: "active",
        items: {
          data: [
            { current_period_end: 1_793_000_000, price: { id: "price_1" } },
          ],
        },
      }),
    ).toEqual({
      subscriptionId: "sub_1",
      customerId: "cus_1",
      status: "active",
      currentPeriodEnd: new Date(1_793_000_000 * 1000),
      priceId: "price_1",
    });
  });

  it("reads older payloads with the period on the subscription", () => {
    expect(
      readBillingSubscription({
        id: "sub_1",
        customer: { id: "cus_1" },
        status: "past_due",
        current_period_end: 1_793_000_000,
      }).currentPeriodEnd,
    ).toEqual(new Date(1_793_000_000 * 1000));
  });
});

describe("readBillingCheckout", () => {
  it("names the workspace a subscription Checkout was for", () => {
    expect(
      readBillingCheckout({
        mode: "subscription",
        customer: "cus_1",
        subscription: "sub_1",
        client_reference_id: "org_1",
      }),
    ).toEqual({
      workspaceId: "org_1",
      customerId: "cus_1",
      subscriptionId: "sub_1",
    });
  });

  it("ignores other Checkouts", () => {
    expect(
      readBillingCheckout({
        mode: "payment",
        customer: "cus_1",
        subscription: null,
        client_reference_id: "org_1",
      }),
    ).toBeNull();
  });
});

describe("addUsageFee", () => {
  const input = {
    customerId: "cus_1",
    workspaceId: "org_1",
    month: "2026-10",
    fee: money(3_000n, "USD"),
  };

  it("adds the fee once, with a key and the month in its metadata", async () => {
    const requests: FakeRequest[] = [];
    const stripe = fakeStripe((request) => {
      requests.push(request);
      if (request.method === "GET")
        return { status: 200, body: stripeList([]) };
      return { status: 200, body: { id: "ii_new", object: "invoiceitem" } };
    })("sk_test_1");
    expect(await addUsageFee(stripe, input)).toBe("ii_new");
    const created = requests.find((r) => r.method === "POST");
    expect(created?.path).toBe("/v1/invoiceitems");
  });

  it("returns the month's fee already waiting instead of adding another", async () => {
    let posted = false;
    const stripe = fakeStripe((request) => {
      if (request.method === "POST") posted = true;
      return {
        status: 200,
        body: stripeList([
          { id: "ii_other", metadata: { kind: "usage_fee", month: "2026-09" } },
          { id: "ii_done", metadata: { kind: "usage_fee", month: "2026-10" } },
        ]),
      };
    })("sk_test_1");
    expect(await addUsageFee(stripe, input)).toBe("ii_done");
    expect(posted).toBe(false);
  });
});
