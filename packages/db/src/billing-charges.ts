import {
  type BillingMonth,
  type BillingStanding,
  type BillingTerms,
  billingMonth,
  billingStanding,
  money,
  type OwedFee,
  type UnpaidFee,
} from "@dop/core";
import {
  and,
  asc,
  eq,
  isNotNull,
  isNull,
  lte,
  type SQL,
  sql,
} from "drizzle-orm";
import { billingTermsFor } from "./billing-terms.ts";
import type { Executor } from "./client.ts";
import { isFreeWorkspace } from "./free-workspaces.ts";
import { billingCharges, workspaceBilling } from "./schema/billing.ts";

type Scope = { workspaceId: string; livemode: boolean };

const PAYING = new Set(["active", "trialing"]);

/**
 * `problemSince` for a subscription moving to `status` at `at`: cleared
 * while it's paying; otherwise when it first stopped, kept through later
 * updates so the grace never restarts.
 */
export function problemSinceAfter(status: string, at: Date): SQL | null {
  if (PAYING.has(status)) return null;
  return sql`coalesce(${workspaceBilling.problemSince}, ${at.toISOString()}::timestamptz)`;
}

/**
 * The workspace's oldest monthly fee its card declined, which starts the
 * clock towards locking until it's paid on Stripe's page. A fee still being
 * charged isn't one.
 */
export async function unpaidFee(
  db: Executor,
  input: Scope,
): Promise<UnpaidFee | null> {
  const [row] = await db
    .select()
    .from(billingCharges)
    .where(
      and(
        eq(billingCharges.workspaceId, input.workspaceId),
        eq(billingCharges.livemode, input.livemode),
        eq(billingCharges.standalone, true),
        isNull(billingCharges.settledAt),
        isNotNull(billingCharges.payUrl),
      ),
    )
    .orderBy(asc(billingCharges.month))
    .limit(1);
  if (!row?.payUrl) return null;
  return {
    month: row.month as BillingMonth,
    fee: money(row.amount, "USD"),
    payUrl: row.payUrl,
    declinedAt: row.declinedAt ?? row.createdAt,
  };
}

/**
 * The workspace's oldest monthly fee that's owed but not yet on an invoice:
 * Stripe hasn't been asked for it because there's no card to charge. With
 * no card, that's what starts the clock towards locking, from the day the
 * owner was told it would be charged. A fee they haven't been told about,
 * or whose day hasn't come, isn't owed yet.
 */
export async function owedFee(
  db: Executor,
  input: Scope & { now: Date },
): Promise<OwedFee | null> {
  const [row] = await db
    .select()
    .from(billingCharges)
    .where(
      and(
        eq(billingCharges.workspaceId, input.workspaceId),
        eq(billingCharges.livemode, input.livemode),
        eq(billingCharges.standalone, true),
        isNull(billingCharges.settledAt),
        isNull(billingCharges.stripeInvoiceId),
        isNotNull(billingCharges.noticedAt),
        lte(billingCharges.chargeFrom, input.now),
      ),
    )
    .orderBy(asc(billingCharges.month))
    .limit(1);
  if (!row) return null;
  return {
    month: row.month as BillingMonth,
    fee: money(row.amount, "USD"),
    since: row.chargeFrom ?? row.createdAt,
  };
}

/**
 * Where the workspace's billing stands (see billingStanding), or null when
 * all is well, the workspace is free, or billing is off: no terms for this
 * month, from our staff or the install's env.
 */
export async function workspaceStanding(
  db: Executor,
  input: Scope & { now: Date; defaults: BillingTerms | null },
): Promise<BillingStanding | null> {
  if (await isFreeWorkspace(db, input.workspaceId)) return null;
  const terms = await billingTermsFor(db, {
    livemode: input.livemode,
    month: billingMonth(input.now),
    defaults: input.defaults,
  });
  if (!terms) return null;
  const [row] = await db
    .select({
      status: workspaceBilling.subscriptionStatus,
      problemSince: workspaceBilling.problemSince,
    })
    .from(workspaceBilling)
    .where(
      and(
        eq(workspaceBilling.workspaceId, input.workspaceId),
        eq(workspaceBilling.livemode, input.livemode),
      ),
    );
  return billingStanding({
    subscriptionStatus: row?.status ?? null,
    problemSince: row?.problemSince ?? null,
    unpaidFee: await unpaidFee(db, input),
    owedFee: await owedFee(db, input),
    now: input.now,
  });
}

/**
 * Whether the workspace's affiliate tracking is paused for not paying:
 * its new sales are held, and credited in order once it pays.
 */
export async function trackingPaused(
  db: Executor,
  input: Scope & { now: Date; defaults: BillingTerms | null },
): Promise<boolean> {
  return (await workspaceStanding(db, input))?.stage === "paused";
}
