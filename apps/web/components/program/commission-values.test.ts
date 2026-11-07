import { expect, it } from "vitest";
import {
  commissionFormSchema,
  commissionFormValues,
  commissionOf,
  emptyCommission,
} from "./commission-values";

it("round-trips a custom rate through the form", () => {
  const rules = [
    {
      reward: { type: "flat", amount: { amount: "4999", currency: "EUR" } },
      duration: { type: "once" },
    },
    {
      reward: { type: "percentage", basisPoints: 1_250 },
      duration: { type: "months", months: 6 },
      initialReward: { basisPoints: 5_000, payments: 3 },
    },
  ] as const;
  for (const rule of rules) {
    const values = commissionFormValues(rule);
    expect(commissionFormSchema.safeParse(values).success).toBe(true);
    expect(commissionOf(values)).toEqual(rule);
  }
});

it("checks only the commission fields", () => {
  const invalid = { ...emptyCommission, percent: "120", duration: "months" };
  const result = commissionFormSchema.safeParse({ ...invalid, months: "0" });
  expect(result.error?.issues.map((issue) => issue.path[0])).toEqual([
    "percent",
    "months",
  ]);
  expect(commissionFormSchema.safeParse(emptyCommission).success).toBe(true);
});
