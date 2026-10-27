import { expect, it } from "vitest";
import { toltRule } from "./tolt-rules.ts";

const simple = {
  event: "transaction_created",
  action_type: "generate_commission",
  active: true,
  campaign_id: null,
  action: { type: "percentage", value: 20 },
  conditions: null,
  partner_overrides: [],
  link_overrides: [],
  options: {
    auto_approval: { type: "delay", delay_days: 30 },
    product_limits: { enabled: false },
    prorate_yearly_subscription: { enabled: false },
  },
};
it("copies documented unconditional Tolt percentage flows and their hold periods", () => {
  expect(toltRule({ cookie_duration: 60 }, [simple])).toEqual({
    commissionType: "percentage",
    basisPoints: 2000,
    amount: null,
    currency: null,
    duration: "lifetime",
    months: null,
    cookieDays: 60,
    holdDays: 30,
    attribution: "first_click",
  });
});
it("recognizes the first-payment condition and refuses overlapping or customized flows", () => {
  expect(
    toltRule({ cookie_duration: 60 }, [
      {
        ...simple,
        conditions: {
          kind: "condition",
          type: "customer_transaction_count",
          operator: "equals",
          value: "1",
        },
      },
    ])?.duration,
  ).toBe("once");
  expect(toltRule({ cookie_duration: 60 }, [simple, simple])).toBeNull();
  expect(
    toltRule({ cookie_duration: 60 }, [
      { ...simple, partner_overrides: [{ partner_id: "special" }] },
    ]),
  ).toBeNull();
  expect(
    toltRule({ cookie_duration: 60 }, [
      {
        ...simple,
        conditions: {
          kind: "condition",
          type: "product_id",
          operator: "equals",
          value: "prod1",
        },
      },
    ]),
  ).toBeNull();
});
