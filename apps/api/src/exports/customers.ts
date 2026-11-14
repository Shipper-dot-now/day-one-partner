import { csvPlain, csvText } from "@dop/core";
import { affiliates, type Database, programs, referrals, user } from "@dop/db";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { dateRange, type ExportFilter } from "./filters.ts";
import { type ExportPager, pageOf } from "./stream.ts";

export const CUSTOMER_COLUMNS = [
  "referral_id",
  "referred_at",
  "source",
  "stripe_customer_id",
  "stripe_payment_intent_id",
  "affiliate_id",
  "affiliate_name",
  "affiliate_email",
  "program_id",
  "program_name",
  "livemode",
  // Added after the first release, so they go last.
  "provider",
  "provider_customer_id",
];

/**
 * When the customer was referred: the recorded moment, else (imported
 * customers) the switch-over, else when we wrote it down.
 */
const referredAt = sql<Date>`coalesce(${referrals.referredAt}, ${referrals.importedCutoverAt}, ${referrals.createdAt})`;

/**
 * The customers each affiliate referred, in the app's Stripe mode: by
 * link, coupon, metadata, import or by hand (`source`), in the order they
 * were recorded. A guest checkout has a payment instead of a customer.
 */
export function customerPages(
  db: Database,
  input: ExportFilter & { workspaceId: string; livemode: boolean },
): ExportPager {
  return async ({ after, size }) => {
    const found = await db
      .select({
        id: referrals.id,
        referral: referrals,
        referredAt: sql<Date>`${referredAt}`.mapWith(referrals.createdAt),
        programName: programs.name,
        name: user.name,
        email: user.email,
      })
      .from(referrals)
      .innerJoin(affiliates, eq(affiliates.id, referrals.affiliateId))
      .innerJoin(user, eq(user.id, affiliates.userId))
      .innerJoin(programs, eq(programs.id, referrals.programId))
      .where(
        and(
          eq(referrals.workspaceId, input.workspaceId),
          eq(referrals.livemode, input.livemode),
          input.programId
            ? eq(referrals.programId, input.programId)
            : undefined,
          dateRange(referredAt, input),
          after ? gt(referrals.id, after) : undefined,
        ),
      )
      .orderBy(asc(referrals.id))
      .limit(size);
    return pageOf(found, size, ({ referral: r, ...row }) => [
      csvPlain(r.id),
      csvPlain(row.referredAt.toISOString()),
      csvPlain(r.source),
      csvText(r.stripeCustomerId ?? ""),
      csvText(r.stripePaymentIntentId ?? ""),
      csvPlain(r.affiliateId),
      csvText(row.name),
      csvText(row.email),
      csvPlain(r.programId),
      csvText(row.programName),
      csvPlain(String(r.livemode)),
      csvPlain(r.provider),
      csvText(r.providerCustomerId ?? ""),
    ]);
  };
}
