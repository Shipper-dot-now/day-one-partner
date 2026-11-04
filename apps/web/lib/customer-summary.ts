type Counts = {
  importedCustomers: number;
  activeCustomers: number;
  queuedCustomers: number;
  pendingReviewCustomers: number;
  awaitingPaymentCustomers: number;
  cancelledCustomers: number;
};

const n = (value: number) => value.toLocaleString("en-US");

/**
 * Where an import's customers stand, like "668 customers imported: 15
 * active, 0 queued, 10 need review, 62 cancelled, 581 haven't paid yet".
 */
export function customerSummary(counts: Counts) {
  const parts = [
    `${n(counts.activeCustomers)} active`,
    `${n(counts.queuedCustomers)} queued`,
    `${n(counts.pendingReviewCustomers)} need review`,
  ];
  // Not paying at the source and not in Stripe: kept, nothing to review.
  if (counts.cancelledCustomers > 0)
    parts.push(`${n(counts.cancelledCustomers)} cancelled`);
  if (counts.awaitingPaymentCustomers > 0)
    parts.push(`${n(counts.awaitingPaymentCustomers)} haven't paid yet`);
  return `${n(counts.importedCustomers)} customers imported: ${parts.join(", ")}`;
}
