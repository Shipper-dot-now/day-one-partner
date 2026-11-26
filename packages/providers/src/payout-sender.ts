/**
 * What every payout provider (PayPal, Wise, and later others such as
 * Stripe) does for automatic payouts, so the scheduling, sending and
 * settling around it is the same whichever one a company connects. Money
 * always moves from the company's own account; we only ask the provider
 * to send it and read back what happened.
 */

/** One promoter's payment, keyed by our payout id. */
export type OutgoingPayment = {
  /** Our payout id: the provider's idempotency key for this payment. */
  key: string;
  /** Minor units of `currency`. */
  amount: bigint;
  currency: string;
  recipientEmail: string;
  recipientName: string;
  /** Shown to the promoter, e.g. "Affiliate commissions from Acme". */
  note: string;
};

/** What the provider recorded for each payment it accepted. */
export type SentPayments = {
  /** The provider's id for the whole send, if it has one. */
  providerBatchId: string | null;
  items: {
    key: string;
    providerItemId: string | null;
    /** Set when the provider refused this one outright. */
    error: string | null;
  }[];
};

/**
 * Where a payment stands, in our terms:
 * - pending: still on its way, or waiting for the company to fund it;
 * - paid: the money left the company's account (PayPal's unclaimed
 *   payments count: they come back later as returned if never claimed);
 * - failed: it never left, so it's payable again;
 * - returned: it left, then came back.
 */
export type PaymentOutcome = "pending" | "paid" | "failed" | "returned";

export type PaymentStatus = {
  key: string;
  outcome: PaymentOutcome;
  /** The provider's own status word, kept for the company to see. */
  providerStatus: string;
  /** The provider's id for this one payment, once it has one. */
  providerItemId?: string | null;
  /** Why it failed or came back, in words for the company. */
  reason: string | null;
};

export type PayoutSender = {
  /**
   * Checks the provider will take requests (e.g. signs in), before
   * anything is submitted: a refusal here means nothing was sent.
   */
  prepare: () => Promise<void>;
  /**
   * Sends the payments. Must be safe to call again with the same keys
   * after a timeout: the provider is asked to do each payment once.
   */
  send: (
    payments: OutgoingPayment[],
    batch: { key: string },
  ) => Promise<SentPayments>;
  /** Where each sent payment stands now. */
  status: (
    sent: {
      key: string;
      providerBatchId: string | null;
      providerItemId: string | null;
    }[],
  ) => Promise<PaymentStatus[]>;
};
