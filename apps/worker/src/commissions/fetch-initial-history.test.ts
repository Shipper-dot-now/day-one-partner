import { fakeStripe, permissionError, stripeList } from "@dop/stripe/testing";
import { describe, expect, it } from "vitest";
import { historyStripe, sale } from "../test/initial-rate-fixtures.ts";
import { fetchInitialPaymentHistory } from "./fetch-initial-history.ts";

describe("successful sale history", () => {
  it("reads every page and keeps refunded and ineligible successful sales", async () => {
    const calls: string[] = [];
    const stripe = fakeStripe(({ path, query }) => {
      expect(path).toBe("/v1/charges");
      expect(query.get("customer")).toBe("cus_1");
      expect(query.get("expand[0]")).toBe("data.payment_intent");
      const cursor = query.get("starting_after") ?? "";
      calls.push(cursor);
      return {
        status: 200,
        body: cursor
          ? stripeList([
              sale("ch_old", 100, { refunded: true, amount_refunded: 5_880 }),
            ])
          : stripeList(
              [
                sale("ch_new", 200),
                sale("ch_failed", 150, { paid: false, status: "failed" }),
              ],
              true,
            ),
      };
    })("rk_test_initial_rates");
    const result = await fetchInitialPaymentHistory({
      stripe,
      customerId: "cus_1",
      invoiceIds: [],
      livemode: false,
    });
    expect(calls).toEqual(["", "ch_failed"]);
    expect(result.sales.map((row) => row.id)).toEqual(["ch_new", "ch_old"]);
  });

  it.each([
    sale("ch_1", 100, { customer: "cus_other" }),
    sale("ch_1", 100, { livemode: true }),
    sale("ch_1", 100, { payment_intent: "pi_1" }),
    sale("ch_1", 100, { payment_method_details: { type: "us_bank_account" } }),
  ])("rejects unverifiable source history %#", async (charge) => {
    await expect(
      fetchInitialPaymentHistory({
        stripe: historyStripe({ charges: [charge] }),
        customerId: "cus_1",
        invoiceIds: [],
        livemode: false,
      }),
    ).rejects.toThrow();
  });

  it("counts a card payment captured after it was authorised, not one never captured", async () => {
    // Recent, so Stripe still lists the capture.
    const now = Math.floor(Date.now() / 1000);
    const manual = { payment_intent: { id: "pi_m", capture_method: "manual" } };
    const result = await fetchInitialPaymentHistory({
      stripe: historyStripe({
        captures: [
          {
            created: now - 100,
            data: { object: sale("ch_captured", now - 300, manual) },
          },
        ],
        charges: [
          sale("ch_auto", now - 200),
          sale("ch_captured", now - 300, manual),
          sale("ch_authorised_only", now - 400, { ...manual, captured: false }),
        ],
      }),
      customerId: "cus_1",
      invoiceIds: [],
      livemode: false,
    });
    expect(result.sales[1]?.createdAt).toEqual(new Date((now - 100) * 1000));
    expect(result.sales.map((row) => row.id)).toEqual([
      "ch_auto",
      "ch_captured",
    ]);
  });

  it("requires a customer identity and propagates permission failures", async () => {
    const stripe = fakeStripe(() => permissionError)("rk_test_initial_rates");
    await expect(
      fetchInitialPaymentHistory({
        stripe,
        customerId: null,
        invoiceIds: [],
        livemode: false,
      }),
    ).rejects.toThrow("verified customer");
    await expect(
      fetchInitialPaymentHistory({
        stripe,
        customerId: "cus_1",
        invoiceIds: [],
        livemode: false,
      }),
    ).rejects.toThrow("permissions");
  });
});
