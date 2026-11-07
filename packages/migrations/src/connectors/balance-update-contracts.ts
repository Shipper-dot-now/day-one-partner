import { z } from "@hono/zod-openapi";

const Money = z.object({ amount: z.string(), currency: z.string() });

/** An affiliate's opening balance in one currency, by part. */
const BalanceParts = z.object({
  owed: Money,
  /** Not due yet at the source: owed on its own date. */
  pending: Money,
  held: Money,
});

const Affiliate = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
});

/**
 * What updating an import's opening balances to its current rules would
 * change, before anything is written. Apply it with its fingerprint.
 */
export const BalanceUpdatePreview = z
  .object({
    fingerprint: z.string(),
    changes: z.array(
      z.object({
        affiliate: Affiliate,
        before: BalanceParts,
        after: BalanceParts,
      }),
    ),
    /** Affiliates left as they are, and why. */
    skipped: z.array(
      z.object({
        /** The referrer at the source: their program and promoter IDs. */
        referrer: z.string(),
        affiliate: Affiliate.nullable(),
        reason: z.enum(["released", "reversed", "paid_out", "conflict"]),
        message: z.string(),
      }),
    ),
  })
  .openapi("MigrationBalanceUpdatePreview");

export const BalanceUpdateApply = z
  .object({ fingerprint: z.string().min(1).max(200) })
  .openapi("MigrationBalanceUpdateApply");

export const BalanceUpdateResult = z
  .object({ updated: z.int().nonnegative() })
  .openapi("MigrationBalanceUpdateResult");
