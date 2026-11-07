import { expect, it } from "vitest";
import {
  type AdjustValues,
  adjustmentRequest,
  adjustSchema,
  emptyAdjustment,
} from "./adjust-values";

const id = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

it("turns major units into signed minor units, exactly", () => {
  const up: AdjustValues = {
    ...emptyAdjustment,
    amount: "12.34",
    reason: " Deal ",
  };
  expect(adjustmentRequest(up, { currency: "USD", id })).toEqual({
    id,
    amount: { amount: "1234", currency: "USD" },
    reason: "Deal",
  });
  const down: AdjustValues = { ...up, direction: "decrease", amount: "500" };
  expect(adjustmentRequest(down, { currency: "JPY", id }).amount).toEqual({
    amount: "-500",
    currency: "JPY",
  });
});

it("checks the amount against the currency and what's left", () => {
  const schema = adjustSchema("USD", 1000n);
  const valid = { direction: "decrease", amount: "10", reason: "Mistake" };
  expect(schema.safeParse(valid).success).toBe(true);
  for (const amount of ["", "0", "1.234", "-5", "abc"]) {
    expect(schema.safeParse({ ...valid, amount }).success).toBe(false);
  }
  expect(schema.safeParse({ ...valid, amount: "10.01" }).success).toBe(false);
  expect(
    schema.safeParse({ ...valid, direction: "increase", amount: "10.01" })
      .success,
  ).toBe(true);
  expect(schema.safeParse({ ...valid, reason: "  " }).success).toBe(false);
});
