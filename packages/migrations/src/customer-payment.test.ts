import { expect, it } from "vitest";
import { awaitingFirstPayment } from "./customer-payment.ts";

it("counts only a plain pre-payment state with no customer date as never paid", () => {
  expect(awaitingFirstPayment({ state: "signup", customerSince: null })).toBe(
    true,
  );
  expect(awaitingFirstPayment({ state: "Lead", customerSince: null })).toBe(
    true,
  );
  // Became a customer at some point, or the source doesn't say: review.
  expect(
    awaitingFirstPayment({ state: "signup", customerSince: "2026-01-02" }),
  ).toBe(false);
  expect(
    awaitingFirstPayment({ state: "cancelled", customerSince: null }),
  ).toBe(false);
  expect(awaitingFirstPayment({ state: null, customerSince: null })).toBe(
    false,
  );
});
