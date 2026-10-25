import { expect, it } from "vitest";
import { describeCommission } from "@/lib/commission";
import {
  emptyProgram,
  programFormSchema,
  programFormValues,
  programRequest,
} from "./program-form-values";

it("preserves the initial tier when editing a program", () => {
  const values = {
    ...emptyProgram,
    name: "Partners",
    slug: "partners",
    websiteUrl: "https://example.com",
    duration: "lifetime",
    initialRate: "payments",
    initialPercent: "50",
    initialPayments: "1",
  } as const;
  const request = programRequest(values);
  expect(request.commission.initialReward).toEqual({
    basisPoints: 5_000,
    payments: 1,
  });
  const edited = programFormValues({
    ...request,
    id: crypto.randomUUID(),
    signupUrl: "https://example.com/join/partners",
    createdAt: new Date().toISOString(),
  });
  expect(programFormSchema.safeParse(edited).success).toBe(true);
  expect(programRequest(edited).commission).toEqual(request.commission);
  expect(describeCommission(request.commission)).toBe(
    "50% of the first payment, then 20% of each later payment",
  );
});

it("validates the tier and allows intentionally returning to a single rate", () => {
  const values = {
    ...emptyProgram,
    name: "Partners",
    slug: "partners",
    websiteUrl: "https://example.com",
    initialRate: "payments",
    initialPercent: "101",
    initialPayments: "1.5",
  } as const;
  expect(programFormSchema.safeParse(values).success).toBe(false);
  expect(
    programRequest({ ...values, initialRate: "none" }).commission.initialReward,
  ).toBeUndefined();
});
