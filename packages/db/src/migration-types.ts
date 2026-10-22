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
  id: string;
  promoterId: string;
  amount: string;
  currency: string;
};
export type MigrationRowData =
  | MigrationPromoterData
  | MigrationCustomerData
  | MigrationBalanceData;
export type MigrationConfiguration = {
  source: MigrationSource;
  sourceAccount: string;
  programId: string;
  livemode: boolean;
  cutoverAt: string;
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
