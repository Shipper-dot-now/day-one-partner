import {
  type CommissionRule,
  csvPlain,
  csvText,
  toDecimalString,
} from "@dop/core";
import {
  affiliateCommissionRules,
  affiliates,
  commissionRuleOf,
  type Database,
  payingCustomerCounts,
  programs,
  user,
} from "@dop/db";
import { and, asc, eq, gt } from "drizzle-orm";
import { codesByAffiliate } from "../programs/queries.ts";
import { dateRange, type ExportFilter } from "./filters.ts";
import { type ExportPager, pageOf } from "./stream.ts";

export const AFFILIATE_COLUMNS = [
  "affiliate_id",
  "program_id",
  "program_name",
  "name",
  "email",
  "status",
  "applied_at",
  "decided_at",
  "referral_codes",
  "custom_rate",
  "paying_customers",
];

function percent(basisPoints: number): string {
  const whole = Math.floor(basisPoints / 100);
  const cents = basisPoints % 100;
  if (cents === 0) return `${whole}%`;
  return `${whole}.${String(cents).padStart(2, "0").replace(/0$/, "")}%`;
}

/** "20% for 12 months; first 3 payments at 50%", "15.00 USD once". */
export function ruleText({
  reward,
  duration,
  initialReward,
}: CommissionRule): string {
  const amount =
    reward.type === "percentage"
      ? percent(reward.basisPoints)
      : `${toDecimalString(reward.amount)} ${reward.amount.currency}`;
  const lasting = {
    once: "once",
    months: `for ${duration.type === "months" ? duration.months : 0} months`,
    lifetime: "for life",
  }[duration.type];
  const initial = initialReward
    ? `; first ${initialReward.payments} payments at ${percent(initialReward.basisPoints)}`
    : "";
  return `${amount} ${lasting}${initial}`;
}

/**
 * A workspace's affiliates, a page at a time in the order they joined.
 * Paying customers are counted in the app's Stripe mode, as tiers count.
 */
export function affiliatePages(
  db: Database,
  input: ExportFilter & { workspaceId: string; livemode: boolean },
): ExportPager {
  return async ({ after, size }) => {
    const found = await db
      .select({
        id: affiliates.id,
        affiliate: affiliates,
        programName: programs.name,
        name: user.name,
        email: user.email,
        rate: affiliateCommissionRules,
      })
      .from(affiliates)
      .innerJoin(user, eq(user.id, affiliates.userId))
      .innerJoin(programs, eq(programs.id, affiliates.programId))
      .leftJoin(
        affiliateCommissionRules,
        eq(affiliateCommissionRules.affiliateId, affiliates.id),
      )
      .where(
        and(
          eq(affiliates.workspaceId, input.workspaceId),
          input.programId
            ? eq(affiliates.programId, input.programId)
            : undefined,
          dateRange(affiliates.appliedAt, input),
          after ? gt(affiliates.id, after) : undefined,
        ),
      )
      .orderBy(asc(affiliates.id))
      .limit(size);
    const ids = found.map((row) => row.id);
    const [codes, paying] = await Promise.all([
      codesByAffiliate(db, ids),
      payingCustomerCounts(db, { affiliateIds: ids, livemode: input.livemode }),
    ]);
    return pageOf(found, size, ({ affiliate: a, ...row }) => [
      csvPlain(a.id),
      csvPlain(a.programId),
      csvText(row.programName),
      csvText(row.name),
      csvText(row.email),
      csvPlain(a.status),
      csvPlain(a.appliedAt.toISOString()),
      csvPlain(a.decidedAt?.toISOString() ?? ""),
      csvText((codes.get(a.id) ?? []).join(" ")),
      csvPlain(row.rate ? ruleText(commissionRuleOf(row.rate)) : ""),
      csvPlain(String(paying.get(a.id) ?? 0)),
    ]);
  };
}
