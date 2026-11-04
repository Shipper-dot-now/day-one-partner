import { z } from "@hono/zod-openapi";
import { SourceCustomer } from "./source-customers.ts";

export const CustomerProfile = SourceCustomer.omit({ original: true }).openapi(
  "ImportedCustomerProfile",
);
export const CustomerStatus = z
  .object({
    id: z.uuid(),
    source: z.string(),
    sourceAccount: z.string(),
    programId: z.uuid(),
    livemode: z.boolean(),
    cutoverAt: z.iso.datetime(),
    profile: CustomerProfile,
    affiliateId: z.uuid().nullable(),
    stripeCustomerId: z.string().nullable(),
    billingEvidence: z.string().nullable(),
    historyKnown: z.boolean(),
    commissionedPayments: z.number().nullable(),
    firstPaidAt: z.iso.datetime().nullable(),
    historyEvidence: z.string().nullable(),
    termsConfirmed: z.boolean(),
    activationStatus: z.enum(["inactive", "queued", "active", "failed"]),
    activationError: z.string().nullable(),
    revision: z.number().int(),
    issues: z.array(z.string()),
  })
  .openapi("ImportedCustomer");
export const CustomerList = z
  .object({
    customers: z.array(CustomerStatus),
    nextCursor: z.uuid().nullable(),
    counts: z.object({
      total: z.number(),
      active: z.number(),
      queued: z.number(),
      unresolvedReferrer: z.number(),
      unverifiedBilling: z.number(),
      /** Signed up but never paid at the source: left out of the list. */
      awaitingPayment: z.number(),
      cancelled: z.number(),
    }),
  })
  .openapi("ImportedCustomerList");
export const CustomerHistory = z.discriminatedUnion("knowledge", [
  z.object({ knowledge: z.literal("unknown") }),
  z
    .object({
      knowledge: z.literal("known"),
      commissionedPayments: z.number().int().min(0).max(2147483647),
      firstPaidAt: z.iso.datetime({ offset: true }).nullable(),
      evidence: z.string().trim().min(1).max(2000),
    })
    .refine(
      (row) => (row.commissionedPayments === 0) === (row.firstPaidAt === null),
      "First commissioned payment and count must agree.",
    ),
]);
export const CustomerReview = z
  .object({
    revision: z.number().int().nonnegative(),
    affiliateId: z.uuid(),
    stripeCustomerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
    billingEvidence: z.string().trim().min(1).max(2000),
    history: CustomerHistory,
    termsConfirmed: z.literal(true),
  })
  .openapi("ImportedCustomerReview");
export const CustomerActivation = z
  .object({ revision: z.number().int().nonnegative() })
  .openapi("ImportedCustomerActivation");
