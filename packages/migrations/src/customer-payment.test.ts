import { expect, it } from "vitest";
import { awaitingFirstPayment, noLongerPaying } from "./customer-payment.ts";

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

it("counts a customer who paid and then cancelled as no longer paying", () => {
  const paid = { customerSince: "2026-01-02", cancelledAt: null };
  expect(noLongerPaying({ ...paid, state: "cancelled" })).toBe(true);
  expect(noLongerPaying({ ...paid, state: "Canceled" })).toBe(true);
  expect(
    noLongerPaying({ ...paid, state: "active", cancelledAt: "2026-06-01" }),
  ).toBe(true);
  // Still paying, or never paid at all.
  expect(noLongerPaying({ ...paid, state: "active" })).toBe(false);
  expect(
    noLongerPaying({ state: "signup", customerSince: null, cancelledAt: null }),
  ).toBe(false);
});
