import type {
  MigrationPromoterData,
  MigrationRawRow,
  MigrationSourceCustomerData,
} from "./migration-types.ts";

export type SourceRule = {
  commissionType: "percentage" | "flat";
  basisPoints: number | null;
  amount: string | null;
  currency: string | null;
  duration: "once" | "months" | "lifetime";
  months: number | null;
  cookieDays: number;
  holdDays: number;
  attribution: "first_click" | "last_click" | null;
  /** A higher percentage for each customer's first N payments. */
  initialReward?: { basisPoints: number; payments: number } | null;
  /** The Stripe coupon a referred customer gets, if the source gives one. */
  customerCouponId?: string | null;
};
export type SourceProgram = {
  kind: "program";
  id: string;
  name: string;
  websiteUrl: string | null;
  original?: MigrationRawRow;
  rule: SourceRule | null;
  issues: string[];
  blockingReasons?: string[];
  termsFingerprint?: string;
};
export type SourcePromoter = {
  kind: "promoter";
  id: string;
  programId: string;
  /** Archived at the source: imported, suspended, but not counted as active. */
  archived?: true;
  promoter: Omit<MigrationPromoterData, "id" | "sourceCampaign">;
  /**
   * What this membership earns when it differs from its program's rule
   * (a FirstPromoter promoter on another reward than their campaign's):
   * imported as the affiliate's custom rate.
   */
  rule?: SourceRule;
  issues: string[];
};
export type SourceLink = {
  kind: "link";
  id: string;
  programId: string;
  promoterId: string;
  code: string | null;
  parameter?: string;
  url: string;
  issues: string[];
};
export type SourceCustomer = {
  kind: "customer";
  id: string;
  programId: string;
  profile: MigrationSourceCustomerData;
  issues: string[];
};
export type SourceCommission = {
  kind: "commission";
  id: string;
  programId: string;
  promoterId: string;
  customerId: string | null;
  paymentId: string | null;
  paidAt: string | null;
  createdAt?: string;
  amount: string | null;
  currency: string | null;
  dueAt?: string | null;
  countsForHistory?: boolean | null;
  status: "payable" | "held" | "paid" | "excluded" | "unknown";
  issues: string[];
};
export type SourceConfiguration = {
  kind: "configuration";
  id: string;
  programId: string;
  original: MigrationRawRow;
  issues: string[];
};
export type SourcePayout = {
  kind: "payout";
  id: string;
  programId: string;
  promoterId: string;
  commissionIds: string[];
  status: "paid" | "processing" | "unpaid" | "unknown";
  issues: string[];
};
export type SourceRecord =
  | SourceConfiguration
  | SourcePayout
  | SourceProgram
  | SourcePromoter
  | SourceLink
  | SourceCustomer
  | SourceCommission;
