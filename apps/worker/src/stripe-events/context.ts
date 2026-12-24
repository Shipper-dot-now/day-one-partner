import type { Executor, ProviderEvent } from "@dop/db";
import type { FirstPayment } from "../attribution/signup-credit.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";

export type EventContext = {
  /** The open transaction the event is being processed in. */
  db: Executor;
  event: ProviderEvent;
  /**
   * The workspace the event's Stripe account is actively connected to; null
   * for unknown or disconnected accounts, whose events credit nothing.
   */
  workspaceId: string | null;
  now: Date;
  resolvedPromotionCodeIds?: string[];
  initialPaymentHistory?: InitialPaymentHistory | undefined;
  /** When the customer first paid, looked up before the transaction. */
  firstPayment?: FirstPayment | undefined;
  /**
   * The event's payment was made by a billing tool charging through Stripe
   * for a referred customer, outside Stripe's invoices and Checkout.
   */
  billingToolPayment?: boolean | "unreferred";
  pastCharges?: ReadonlyMap<string, boolean> | undefined;
  /**
   * For Paddle payments: the customer's email, looked up before the
   * transaction (Paddle's events leave it out). Undefined when not looked up.
   */
  customerEmail?: string | null | undefined;
  /** Hashes IPs the way click recording does, for the self-referral check. */
  hashIp: (ip: string) => string;
};

export type EventHandler = (context: EventContext) => Promise<void>;
