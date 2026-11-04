import { expect, it } from "vitest";
import { billingReferenceOf } from "./billing-reference.ts";

it("reads the customer ID Chargebee writes into a Stripe customer", () => {
  expect(billingReferenceOf("Chargebee handle: 100042")).toBe("100042");
  expect(billingReferenceOf("Chargebee handle: 16A12xRq5gcrE6UQ")).toBe(
    "16A12xRq5gcrE6UQ",
  );
  expect(billingReferenceOf("  chargebee handle:169IWYSUStsxW1KqL ")).toBe(
    "169IWYSUStsxW1KqL",
  );
});

it("finds nothing in other descriptions", () => {
  expect(billingReferenceOf(null)).toBeNull();
  expect(billingReferenceOf("")).toBeNull();
  expect(billingReferenceOf("VIP customer")).toBeNull();
  expect(billingReferenceOf("Chargebee handle: two words")).toBeNull();
  expect(billingReferenceOf("Old Chargebee handle: 100042")).toBeNull();
});
