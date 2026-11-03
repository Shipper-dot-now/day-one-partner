type Counts = {
  importedCustomers: number;
  activeCustomers: number;
  queuedCustomers: number;
  pendingReviewCustomers: number;
  awaitingPaymentCustomers: number;
};

const n = (value: number) => value.toLocaleString("en-US");

/**
 * Where an import's customers stand, like "668 customers imported: 0 active,
 * 0 queued, 87 need review, 581 haven't paid yet".
 */
export function customerSummary(counts: Counts) {
  const parts = [
    `${n(counts.activeCustomers)} active`,
    `${n(counts.queuedCustomers)} queued`,
    `${n(counts.pendingReviewCustomers)} need review`,
  ];
  // Signed up through a referral but never paid: kept, nothing to review.
  if (counts.awaitingPaymentCustomers > 0)
    parts.push(`${n(counts.awaitingPaymentCustomers)} haven't paid yet`);
  return `${n(counts.importedCustomers)} customers imported: ${parts.join(", ")}`;
}
