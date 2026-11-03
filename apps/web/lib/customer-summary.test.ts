import { describe, expect, it } from "vitest";
import { customerSummary } from "./customer-summary";

const counts = {
  importedCustomers: 668,
  activeCustomers: 0,
  queuedCustomers: 0,
  pendingReviewCustomers: 87,
  awaitingPaymentCustomers: 581,
};

describe("customerSummary", () => {
  it("sets customers who never paid apart from those needing review", () => {
    expect(customerSummary(counts)).toBe(
      "668 customers imported: 0 active, 0 queued, 87 need review, 581 haven't paid yet",
    );
  });

  it("leaves out never-paid when there are none", () => {
    expect(customerSummary({ ...counts, awaitingPaymentCustomers: 0 })).toBe(
      "668 customers imported: 0 active, 0 queued, 87 need review",
    );
  });
});
