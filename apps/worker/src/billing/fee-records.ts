import { money } from "@dop/core";
import { type BillingCharge, billingCharges, type Database } from "@dop/db";
import type { Logger } from "@dop/logger";
import type { JobQueue } from "@dop/queue";
import { type FeeInvoice, feeInvoiceNow } from "@dop/stripe";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { chargedDetails, emailOwners } from "./notices.ts";
import type { BillingDeps } from "./usage.ts";

export type FeeDeps = BillingDeps & {
  logger?: Logger;
  /**
   * Where the emails about a fee are sent from. Without it none are, so
   * nothing not announced yet is charged.
   */
  notify?: { boss: JobQueue; webUrl: string };
};

/** One month's fee of one workspace. */
export const chargeKey = (
  charge: Pick<BillingCharge, "workspaceId" | "livemode" | "month">,
) =>
  and(
    eq(billingCharges.workspaceId, charge.workspaceId),
    eq(billingCharges.livemode, charge.livemode),
    eq(billingCharges.month, charge.month),
  );

/** Marks a fee announced, as the email about it is delivered. */
export async function confirmFeeNotice(
  db: Database,
  fee: Pick<BillingCharge, "workspaceId" | "livemode" | "month">,
  now: Date,
): Promise<void> {
  await db
    .update(billingCharges)
    .set({ noticedAt: now })
    .where(and(chargeKey(fee), isNull(billingCharges.noticedAt)));
}

/**
 * Records where a fee's invoice stands: settled once Stripe says it's paid
 * or void, with the owner emailed a receipt when it's paid; declined, from
 * the first decline, which starts the grace before locking. Its pay page is
 * kept current.
 */
export async function record(
  deps: FeeDeps,
  charge: BillingCharge,
  invoice: FeeInvoice & { now: Date },
): Promise<void> {
  await deps.db.transaction(async (tx) => {
    const settled = await tx
      .update(billingCharges)
      .set({
        stripeInvoiceId: invoice.invoiceId,
        payUrl: invoice.payUrl,
        ...(invoice.outcome === "open"
          ? {
              declinedAt: sql`coalesce(${billingCharges.declinedAt}, ${invoice.now.toISOString()}::timestamptz)`,
            }
          : { settledAt: invoice.now }),
      })
      .where(and(chargeKey(charge), isNull(billingCharges.settledAt)))
      .returning({ month: billingCharges.month });
    if (invoice.outcome !== "paid" || settled.length === 0 || !deps.notify) {
      return;
    }
    await emailOwners(tx, deps.notify, {
      workspaceId: charge.workspaceId,
      details: chargedDetails({
        month: charge.month,
        fee: money(charge.amount, "USD"),
      }),
      now: invoice.now,
    });
  });
}

/**
 * Reads every unpaid fee invoice back from Stripe, once a day: a missed
 * `invoice.paid` never keeps a workspace locked, and the pay page stays
 * current.
 */
export async function recheckOpen(deps: FeeDeps, now: Date): Promise<number> {
  const open = await deps.db
    .select()
    .from(billingCharges)
    .where(
      and(
        eq(billingCharges.livemode, deps.livemode),
        eq(billingCharges.standalone, true),
        isNotNull(billingCharges.stripeInvoiceId),
        isNull(billingCharges.settledAt),
      ),
    );
  let failed = 0;
  for (const charge of open) {
    if (!charge.stripeInvoiceId) continue;
    try {
      const invoice = await feeInvoiceNow(
        deps.billingStripe,
        charge.stripeInvoiceId,
      );
      await record(deps, charge, { ...invoice, now });
    } catch (error) {
      failed += 1;
      deps.logger?.error(
        { err: error, workspaceId: charge.workspaceId, month: charge.month },
        "reading the monthly fee's invoice failed; tried again tomorrow",
      );
    }
  }
  return failed;
}
