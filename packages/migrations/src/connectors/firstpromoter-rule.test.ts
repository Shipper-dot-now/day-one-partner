import type { MigrationRawRow } from "@dop/db";
import { describe, expect, it } from "vitest";
import {
  FIRSTPROMOTER_DEFAULT_HOLD_DAYS,
  firstpromoterRule,
} from "./firstpromoter-rule.ts";

const campaign = { id: 4210, visitor_cookie_life: 60, first_click_model: null };
const firstSale = {
  type: "customer_sales_count",
  value: 1,
  operator: "or",
  condition: "less than or equal to",
  filter_by: null,
};
// A stepped Gold reward, as FirstPromoter returns it.
const stepped = {
  id: 52817,
  promoter_reward_type: "sale",
  new_customers_only: false,
  duration: null,
  duration_in_months: null,
  schemas: [
    { unit: "cash", rules: [firstSale], amount: 50, flat_amount: false },
    { unit: "cash", rules: [], amount: 30, flat_amount: false },
  ],
};

describe("FirstPromoter reward rules", () => {
  it("maps a first-sale step to an initial rate, then the recurring rate", () => {
    expect(firstpromoterRule(campaign, stepped)).toEqual({
      commissionType: "percentage",
      basisPoints: 3000,
      amount: null,
      currency: null,
      duration: "lifetime",
      months: null,
      cookieDays: 60,
      holdDays: FIRSTPROMOTER_DEFAULT_HOLD_DAYS,
      attribution: "last_click",
      initialReward: { basisPoints: 5000, payments: 1 },
    });
  });

  it("maps a single recurring percentage, first click and month limits", () => {
    const rule = firstpromoterRule(
      { ...campaign, first_click_model: true },
      {
        ...stepped,
        duration_in_months: 12,
        schemas: [
          { unit: "cash", rules: [], amount: 12.5, flat_amount: false },
        ],
      },
    );
    expect(rule).toMatchObject({
      basisPoints: 1250,
      duration: "months",
      months: 12,
      attribution: "first_click",
      initialReward: null,
    });
  });

  it.each([
    [
      "a different step condition",
      {
        schemas: [
          {
            ...stepped.schemas[0],
            rules: [{ ...firstSale, type: "customer_age_in_months" }],
          },
          stepped.schemas[1],
        ],
      },
    ],
    [
      "a greater-than condition",
      {
        schemas: [
          {
            ...stepped.schemas[0],
            rules: [{ ...firstSale, condition: "greater than" }],
          },
          stepped.schemas[1],
        ],
      },
    ],
    [
      "a filtered condition",
      {
        schemas: [
          {
            ...stepped.schemas[0],
            rules: [{ ...firstSale, filter_by: "plan" }],
          },
          stepped.schemas[1],
        ],
      },
    ],
    [
      "two conditions",
      {
        schemas: [
          { ...stepped.schemas[0], rules: [firstSale, firstSale] },
          stepped.schemas[1],
        ],
      },
    ],
    [
      "a conditional recurring step",
      {
        schemas: [
          stepped.schemas[0],
          { ...stepped.schemas[1], rules: [firstSale] },
        ],
      },
    ],
    ["three steps", { schemas: [...stepped.schemas, stepped.schemas[1]] }],
    [
      "a flat amount",
      { schemas: [{ ...stepped.schemas[1], flat_amount: true }] },
    ],
    [
      "a non-cash unit",
      { schemas: [{ ...stepped.schemas[1], unit: "credits" }] },
    ],
    [
      "a sub-basis-point rate",
      { schemas: [{ ...stepped.schemas[1], amount: 10.555 }] },
    ],
    ["a new-customers-only reward", { new_customers_only: true }],
    ["a lead reward", { promoter_reward_type: "lead" }],
    ["a fixed duration", { duration: "once" }],
  ])("refuses %s instead of approximating it", (_, change) => {
    expect(
      firstpromoterRule(campaign, { ...stepped, ...change } as MigrationRawRow),
    ).toBeNull();
  });

  it("requires a valid cookie lifetime", () => {
    expect(
      firstpromoterRule({ ...campaign, visitor_cookie_life: 0 }, stepped),
    ).toBeNull();
  });
});

describe("canonical fingerprints", () => {
  it("ignore object key order but not values or array order", async () => {
    const { canonicalFingerprint } = await import("./stable-terms.ts");
    const a = canonicalFingerprint({ b: 1, a: { y: [1, 2], x: null } });
    expect(canonicalFingerprint({ a: { x: null, y: [1, 2] }, b: 1 })).toBe(a);
    expect(canonicalFingerprint({ a: { x: null, y: [2, 1] }, b: 1 })).not.toBe(
      a,
    );
    expect(canonicalFingerprint({ a: { x: null, y: [1, 2] }, b: 2 })).not.toBe(
      a,
    );
  });
});
