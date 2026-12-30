/**
 * Managed payouts: where the hosted service pays promoters for the
 * company, in their country, with their tax form collected. Only this
 * contract is public. The service is a separate package
 * (`@dop/managed-payouts`); the one in this repository offers nothing, so
 * an install without the real one shows managed payouts as unavailable.
 * See docs/payouts.md, "Managed payouts".
 */
import type { Database, PayoutAccount, TAX_FORM_TYPES } from "@dop/db";
import type { Logger } from "@dop/logger";
import type { TokenCipher } from "@dop/stripe";
import type { Fetch } from "./http.ts";
import type { PayoutSender } from "./payout-sender.ts";

export type TaxFormType = (typeof TAX_FORM_TYPES)[number];

/** What the service charges and where it pays, for companies to see. */
export type ManagedPayoutTerms = {
  /** The fee per payout, in basis points of its amount (300 is 3%). */
  feeBasisPoints: number;
  /** The least fee per payout, in minor units, by currency. */
  minimumFee: Readonly<Record<string, bigint>>;
  /** The currencies it pays out (ISO 4217, uppercase as in the ledger). */
  currencies: readonly string[];
  /** Where promoters can be paid (ISO 3166-1 alpha-2). */
  countries: readonly string[];
};

/** What a send would cost the company, per currency. */
export type ManagedQuote = {
  currency: string;
  /** What promoters receive. */
  amount: bigint;
  fee: bigint;
  /** What the company is charged: the amount plus the fee. */
  total: bigint;
}[];

export type TaxFormSummary = {
  formType: TaxFormType;
  legalName: string;
  country: string;
  taxIdLast4: string | null;
  signedAt: Date;
  expiresAt: Date | null;
};

/** Where a promoter stands with the service. */
export type RecipientView = {
  status: "none" | "onboarding" | "active" | "restricted";
  country: string | null;
  /** What the service still needs from them, in words. */
  requirements: string | null;
  /** The form on file, unless it expired. */
  taxForm: TaxFormSummary | null;
  /** Payable now: active with a tax form on file. */
  ready: boolean;
};

/** A tax form as the promoter filled it in, before it's checked. */
export type TaxFormInput = {
  formType: TaxFormType;
  /** The person's name, or the business's for W-8BEN-E. */
  legalName: string;
  /** A business or disregarded entity name (W-9 line 2), if any. */
  businessName: string | null;
  /** W-9 federal tax classification, or W-8BEN-E entity type. */
  entityType: string | null;
  /** Citizenship (W-8BEN), organisation country (W-8BEN-E), or US. */
  country: string;
  address: {
    line1: string;
    line2: string | null;
    city: string;
    region: string | null;
    postalCode: string | null;
    country: string;
  };
  /** SSN or EIN for a W-9; the foreign tax id for a W-8, if they have one. */
  taxId: string | null;
  /** W-8BEN asks for it when there's no foreign tax id. */
  dateOfBirth: string | null;
  /** Typed as their signature. */
  signatureName: string;
  /** They certified the form's statements under penalties of perjury. */
  certified: boolean;
};

export type ManagedPayouts = {
  terms: ManagedPayoutTerms;
  /** What sending these payouts would cost the company. */
  quote: (payouts: { amount: bigint; currency: string }[]) => ManagedQuote;
  /** Sends a workspace's managed payouts (its `managed` payout account). */
  sender: (account: PayoutAccount) => PayoutSender | null;
  /** How the company pays for its payouts: a payment method kept on file. */
  funding: {
    /** A page where the owner saves a payment method. */
    start: (input: {
      workspaceId: string;
      livemode: boolean;
      email: string;
      returnUrl: string;
    }) => Promise<{ url: string }>;
    /** After that page: turns managed payouts on with the saved method. */
    finish: (input: {
      workspaceId: string;
      livemode: boolean;
      userId: string;
      sessionId: string;
      now: Date;
    }) => Promise<{ ok: true } | { ok: false; reason: string }>;
  };
  /** Promoters' accounts with the service, and their tax forms. */
  recipients: {
    /** Where they stand, refreshed from the service. */
    view: (input: {
      userId: string;
      livemode: boolean;
      now: Date;
    }) => Promise<RecipientView>;
    /** A page of the service's where they set up how they're paid. */
    onboard: (input: {
      userId: string;
      email: string;
      livemode: boolean;
      country: string;
      returnUrl: string;
    }) => Promise<
      | { ok: true; url: string }
      | { ok: false; reason: "country_not_supported" | "country_fixed" }
    >;
    /** Checks and keeps a signed tax form, replacing the one on file. */
    submitTaxForm: (input: {
      userId: string;
      form: TaxFormInput;
      now: Date;
    }) => Promise<{ ok: true } | { ok: false; problems: string[] }>;
  };
};

export type ManagedPayoutsDeps = {
  db: Database;
  /** Encrypts tax forms and saved payment details. */
  cipher: TokenCipher;
  logger: Logger;
  /** The install's mode: payouts are live only in live mode. */
  livemode: boolean;
  /** The install's settings; the service reads its own. */
  env: Readonly<Record<string, string | undefined>>;
  /** Tests swap in a fake. */
  fetch?: Fetch;
};

/** Builds the service, or null where the install doesn't offer it. */
export type ManagedPayoutsFactory = (
  deps: ManagedPayoutsDeps,
) => ManagedPayouts | null;
