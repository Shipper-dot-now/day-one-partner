export type MigrationSource = "tolt" | "rewardful" | "firstpromoter" | "dub";
export type MigrationKind = "promoters" | "customers" | "balances";
export type MigrationJsonValue =
  | string
  | number
  | boolean
  | null
  | MigrationJsonValue[]
  | { [key: string]: MigrationJsonValue };
export type MigrationRawRow = Record<string, MigrationJsonValue>;
export type MigrationPromoterData = {
  id: string;
  email: string;
  name: string;
  status: "pending" | "approved" | "rejected" | "suspended";
  codes: string[];
  links: string[];
  sourceCampaign?: string | undefined;
  /** Where the source says they're paid; only for people new to us. */
  payout?: { method: "paypal" | "wise"; email: string } | undefined;
};
export type MigrationCustomerData = {
  id: string;
  promoterId: string;
  stripeCustomerId: string;
  referredAt: string;
  firstPaidAt: string | null;
  commissionedPayments: number;
};
export type MigrationBalanceData = {
  held?: boolean | undefined;
  id: string;
  promoterId: string;
  amount: string;
  currency: string;
};
export type MigrationSourceCustomerData = {
  recordType: "source_customer";
  original: MigrationRawRow;
  id: string;
  email: string | null;
  uid: string | null;
  name: string | null;
  promoterId: string | null;
  promoterEmail: string | null;
  refToken: string | null;
  campaign: string | null;
  state: string | null;
  referredAt: string | null;
  customerSince: string | null;
  cancelledAt: string | null;
  expiresAt: string | null;
  stripeCustomerId: string | null;
  stripeAccountId: string | null;
  requiresReview: boolean;
};
export type MigrationRowData =
  | MigrationPromoterData
  | MigrationSourceCustomerData
  | MigrationCustomerData
  | MigrationBalanceData;
export type MigrationConfiguration = {
  source: MigrationSource;
  sourceAccount: string;
  programId: string;
  livemode: boolean;
  cutoverAt: string;
  customerImportMode?: "profiles" | "prepared" | undefined;
  mapping: Partial<Record<MigrationKind, Record<string, string> | undefined>>;
};
export type MigrationProgressSummary = {
  fingerprint: string;
  promoters: number;
  customers: number;
  balances: number;
  skipped: number;
  totals: { currency: string; amount: string }[];
  trackingParameters?: string[] | undefined;
};

export type MigrationPaymentData = {
  invoiceId: string | null;
  paymentIntentId: string | null;
  customerId: string;
  customerEmail: string | null;
  currency: string;
  paid: string;
  total: string;
  totalExcludingTax: string;
  paidAt: string;
};
