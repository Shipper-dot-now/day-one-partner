import { describe, expect, it } from "vitest";
import { customerSummary } from "./customer-summary";

const counts = {
  importedCustomers: 668,
  activeCustomers: 0,
  queuedCustomers: 0,
  pendingReviewCustomers: 87,
  awaitingPaymentCustomers: 581,
  cancelledCustomers: 0,
};

describe("customerSummary", () => {
  it("sets customers who never paid apart from those needing review", () => {
    expect(customerSummary(counts)).toBe(
      "668 customers imported: 0 active, 0 queued, 87 need review, 581 haven't paid yet",
    );
  });

  it("sets cancelled customers apart too", () => {
    expect(
      customerSummary({
        ...counts,
        activeCustomers: 15,
        pendingReviewCustomers: 10,
        cancelledCustomers: 62,
      }),
    ).toBe(
      "668 customers imported: 15 active, 0 queued, 10 need review, 62 cancelled, 581 haven't paid yet",
    );
  });

  it("leaves out never-paid when there are none", () => {
    expect(customerSummary({ ...counts, awaitingPaymentCustomers: 0 })).toBe(
      "668 customers imported: 0 active, 0 queued, 87 need review",
    );
  });
});
