import type { ReferralHistory } from "@dop/core";
import type { Referral } from "@dop/db";
import type { Payment } from "./earn.ts";

export type SuccessfulSale = {
  id: string;
  paymentIntentId: string | null;
  createdAt: Date;
};

/**
 * Complete successful payment history (Stripe charges, by their ids, or
 * Paddle transactions or Polar orders by theirs), fetched
 * before the money transaction.
 */
export type InitialPaymentHistory = {
  customerId: string | null;
  sales: SuccessfulSale[];
  invoiceSales: Record<string, string[]>;
};

/** Selects the sale's ordinal without depending on webhook arrival order. */
export function initialPaymentProgression(input: {
  payment: Payment;
  referral: Referral;
  initialPayments: number;
  history: InitialPaymentHistory | undefined;
}): Pick<ReferralHistory, "payments" | "firstPaidAt"> {
  const { payment, referral, history, initialPayments } = input;
  if (!history || history.customerId !== payment.customerId) {
    throw new Error("Verified successful payment history is unavailable");
  }
  const ids = payment.invoiceId
    ? history.invoiceSales[payment.invoiceId]
    : null;
  if (payment.invoiceId && !ids) {
    throw new Error("Verified invoice payment history is unavailable");
  }
  const current = history.sales.filter((candidate) => {
    if (payment.provider) return candidate.id === payment.providerPaymentId;
    return ids
      ? ids.includes(candidate.id)
      : candidate.paymentIntentId === payment.paymentIntentId;
  });
  if (current.length !== 1) {
    throw new Error(
      "Initial rates require one verified successful sale per payment",
    );
  }
  const sale = current[0];
  if (!sale)
    throw new Error("Verified successful payment history is unavailable");
  const before = history.sales.filter((row) => row.createdAt < sale.createdAt);
  const tied = history.sales.filter(
    (row) => row.createdAt.getTime() === sale.createdAt.getTime(),
  );
  if (
    tied.length > 1 &&
    before.length < initialPayments &&
    before.length + tied.length > initialPayments
  ) {
    throw new Error(
      "Successful payment order is ambiguous at the initial rate boundary",
    );
  }
  const cutover = referral.importedCutoverAt;
  if (cutover) {
    const previous = history.sales.filter((row) => row.createdAt <= cutover);
    if (previous.length < referral.importedCommissioned) {
      throw new Error("Imported customer payment history is incomplete");
    }
  }
  const first = history.sales.reduce(
    (at, row) => (row.createdAt < at ? row.createdAt : at),
    sale.createdAt,
  );
  return {
    payments: before.length,
    firstPaidAt: referral.importedFirstPaidAt ?? first,
  };
}
