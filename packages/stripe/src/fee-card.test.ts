import { describe, expect, it } from "vitest";
import { adoptSavedCard, readCardChange } from "./fee-card.ts";
import { type FakeRequest, fakeStripe } from "./testing.ts";

const input = { customerId: "cus_1", subscriptionId: "sub_1" };

/** Our Stripe account, with the customer's default card and the subscription's. */
function stripeWith(options: {
  saved: string | null;
  onSubscription: string | null;
  status?: string;
}) {
  const requests: FakeRequest[] = [];
  const stripe = fakeStripe((request) => {
    requests.push(request);
    if (request.path === "/v1/customers/cus_1") {
      return {
        status: 200,
        body: {
          id: "cus_1",
          object: "customer",
          invoice_settings: { default_payment_method: options.saved },
        },
      };
    }
    return {
      status: 200,
      body: {
        id: "sub_1",
        object: "subscription",
        status: options.status ?? "active",
        default_payment_method: options.onSubscription,
      },
    };
  })("sk_test_1");
  const updates = () =>
    requests
      .filter((r) => r.method === "POST")
      .map((r) => ({
        path: r.path,
        card: r.body.get("default_payment_method"),
      }));
  return { stripe, updates };
}

describe("adoptSavedCard", () => {
  it("puts the card saved in the portal on the subscription", async () => {
    const { stripe, updates } = stripeWith({
      saved: "pm_new",
      onSubscription: "pm_declined",
    });
    expect(await adoptSavedCard(stripe, input)).toBe("pm_new");
    expect(updates()).toEqual([
      { path: "/v1/subscriptions/sub_1", card: "pm_new" },
    ]);
  });

  it("leaves a subscription already on that card alone", async () => {
    const { stripe, updates } = stripeWith({
      saved: "pm_new",
      onSubscription: "pm_new",
    });
    expect(await adoptSavedCard(stripe, input)).toBe("pm_new");
    expect(updates()).toEqual([]);
  });

  it("returns the card without touching an ended subscription", async () => {
    const { stripe, updates } = stripeWith({
      saved: "pm_new",
      onSubscription: "pm_declined",
      status: "canceled",
    });
    expect(await adoptSavedCard(stripe, input)).toBe("pm_new");
    expect(updates()).toEqual([]);
  });

  it("is null while the customer has no default card", async () => {
    const { stripe, updates } = stripeWith({
      saved: null,
      onSubscription: "pm_declined",
    });
    expect(await adoptSavedCard(stripe, input)).toBeNull();
    expect(updates()).toEqual([]);
  });
});

describe("readCardChange", () => {
  const customer = { id: "cus_1", object: "customer" };

  it("names the customer whose default card changed", () => {
    expect(
      readCardChange({
        object: customer,
        previous_attributes: {
          invoice_settings: { default_payment_method: "pm_old" },
        },
      }),
    ).toBe("cus_1");
  });

  it("ignores any other change", () => {
    expect(
      readCardChange({
        object: customer,
        previous_attributes: { email: "old@example.com" },
      }),
    ).toBeNull();
    expect(readCardChange({ object: customer })).toBeNull();
    expect(
      readCardChange({
        object: { id: "sub_1", object: "subscription" },
        previous_attributes: { invoice_settings: {} },
      }),
    ).toBeNull();
  });
});
