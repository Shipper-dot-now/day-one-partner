import { z } from "@hono/zod-openapi";

export const MigrationSource = z.enum([
  "tolt",
  "rewardful",
  "firstpromoter",
  "dub",
]);
const id = z.string().trim().min(1).max(200);
const date = z.iso.datetime({ offset: true });
const code = z
  .string()
  .regex(
    /^[a-z0-9_-]{1,32}$/,
    "Use an existing lowercase referral code of 1 to 32 letters, numbers, underscores or hyphens.",
  );
export const ImportPromoter = z
  .object({
    id,
    email: z.email().trim().toLowerCase(),
    name: z.string().trim().min(1).max(200),
    status: z.enum(["pending", "approved", "rejected", "suspended"]),
    sourceCampaign: id.optional(),
    codes: z.array(code).min(1).max(20),
    links: z
      .array(
        z
          .url()
          .max(2000)
          .refine((value) =>
            ["http:", "https:"].includes(new URL(value).protocol),
          ),
      )
      .max(100)
      .default([]),
  })
  .strict()
  .openapi("ImportPromoter");
export const ImportCustomer = z
  .object({
    id,
    promoterId: id,
    stripeCustomerId: z.string().regex(/^cus_[A-Za-z0-9]+$/),
    referredAt: date,
    firstPaidAt: date.nullable(),
    commissionedPayments: z.number().int().min(0).max(2147483647),
  })
  .strict()
  .refine(
    (row) => (row.commissionedPayments === 0) === (row.firstPaidAt === null),
    "First payment date and prior commission count must agree.",
  )
  .openapi("ImportCustomer");
export const ImportBalance = z
  .object({
    held: z.boolean().optional(),
    id,
    promoterId: id,
    amount: z
      .string()
      .regex(/^[1-9][0-9]{0,18}$/)
      .pipe(
        z.string().refine((value) => BigInt(value) <= 9223372036854775807n),
      ),
    currency: z.string().regex(/^[A-Z]{3}$/),
    /**
     * When the old platform would have made it due, if that's after the
     * cutover: pending here until then, and never part of a payout before.
     */
    dueAt: date.optional(),
  })
  .strict()
  .openapi("ImportBalance");
export const MigrationInput = z
  .object({
    source: MigrationSource,
    sourceAccount: id,
    programId: z.uuid(),
    livemode: z.boolean(),
    cutoverAt: date,
    promoters: z.array(ImportPromoter),
    customers: z.array(ImportCustomer),
    balances: z.array(ImportBalance),
  })
  .strict()
  .refine(
    (value) =>
      value.promoters.length + value.customers.length + value.balances.length >
      0,
    "Include at least one record.",
  )
  .openapi("MigrationInput");
export const MigrationSummary = z
  .object({
    fingerprint: z.string(),
    promoters: z.number(),
    customers: z.number(),
    balances: z.number(),
    skipped: z.number(),
    totals: z.array(z.object({ currency: z.string(), amount: z.string() })),
    trackingParameters: z.array(z.string()).optional(),
  })
  .openapi("MigrationSummary");
export type MigrationInput = z.infer<typeof MigrationInput>;
export type ImportPromoter = z.infer<typeof ImportPromoter>;
export type ImportCustomer = z.infer<typeof ImportCustomer>;
export type ImportBalance = z.infer<typeof ImportBalance>;
export type MigrationSummary = z.infer<typeof MigrationSummary>;
