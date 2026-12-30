import { TAX_FORM_TYPES } from "@dop/db";
import type { ManagedPayouts, RecipientView } from "@dop/providers";
import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";

const Country = z.string().regex(/^[A-Z]{2}$/);

export const ManagedPayoutTermsJson = z
  .object({
    /** The fee per payout, in basis points of its amount (300 is 3%). */
    feeBasisPoints: z.number().int(),
    /** The least fee per payout, per currency. */
    minimumFees: z.array(MoneyJson),
    currencies: z.array(z.string()),
    /** Where promoters can be paid (ISO 3166-1 alpha-2). */
    countries: z.array(Country),
  })
  .openapi("ManagedPayoutTerms");

export const ManagedPayoutsJson = z
  .object({
    /** Off where this install doesn't offer managed payouts. */
    available: z.boolean(),
    terms: z.union([ManagedPayoutTermsJson, z.null()]),
    /** The company's setup: its saved payment method. Null until set up. */
    account: z.union([
      z.object({
        status: z.enum(["active", "revoked"]),
        /** The payment method, e.g. "Visa ending 4242". */
        accountName: z.string().nullable(),
        connectedAt: z.iso.datetime(),
      }),
      z.null(),
    ]),
  })
  .openapi("ManagedPayouts");

export const ManagedQuoteJson = z
  .object({
    quote: z.array(
      z.object({
        /** What promoters receive. */
        amount: MoneyJson,
        fee: MoneyJson,
        /** What the company is charged. */
        total: MoneyJson,
      }),
    ),
  })
  .openapi("ManagedQuote");

export const TaxFormSummaryJson = z
  .object({
    formType: z.enum(TAX_FORM_TYPES),
    legalName: z.string(),
    country: Country,
    taxIdLast4: z.string().nullable(),
    signedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
  })
  .openapi("TaxFormSummary");

export const ManagedRecipientJson = z
  .object({
    /** Off where this install doesn't offer managed payouts. */
    available: z.boolean(),
    countries: z.array(Country),
    status: z.enum(["none", "onboarding", "active", "restricted"]),
    country: Country.nullable(),
    /** What the payout service still needs, in words. */
    requirements: z.string().nullable(),
    taxForm: z.union([TaxFormSummaryJson, z.null()]),
    /** Companies using managed payouts can pay them now. */
    ready: z.boolean(),
  })
  .openapi("ManagedRecipient");

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z.string().trim().max(max).nullable().default(null);

/** A tax form as filled in; the service checks it against the form's rules. */
export const TaxFormBody = z
  .object({
    formType: z.enum(TAX_FORM_TYPES),
    legalName: text(200),
    businessName: optionalText(200),
    entityType: optionalText(60),
    country: Country,
    address: z.object({
      line1: text(200),
      line2: optionalText(200),
      city: text(100),
      region: optionalText(100),
      postalCode: optionalText(20),
      country: Country,
    }),
    taxId: optionalText(40),
    dateOfBirth: z.iso.date().nullable().default(null),
    signatureName: text(200),
    certified: z.literal(true),
  })
  .openapi("TaxFormInput");

export function managedTermsToJson(
  terms: ManagedPayouts["terms"],
): z.infer<typeof ManagedPayoutTermsJson> {
  return {
    feeBasisPoints: terms.feeBasisPoints,
    minimumFees: Object.entries(terms.minimumFee).map(([currency, amount]) => ({
      amount: amount.toString(),
      currency,
    })),
    currencies: [...terms.currencies],
    countries: [...terms.countries],
  };
}

export function recipientToJson(
  managed: ManagedPayouts | null,
  view: RecipientView | null,
): z.infer<typeof ManagedRecipientJson> {
  const form = view?.taxForm ?? null;
  return {
    available: managed !== null,
    countries: managed ? [...managed.terms.countries] : [],
    status: view?.status ?? "none",
    country: view?.country ?? null,
    requirements: view?.requirements ?? null,
    taxForm: form && {
      formType: form.formType,
      legalName: form.legalName,
      country: form.country,
      taxIdLast4: form.taxIdLast4,
      signedAt: form.signedAt.toISOString(),
      expiresAt: form.expiresAt?.toISOString() ?? null,
    },
    ready: view?.ready ?? false,
  };
}
