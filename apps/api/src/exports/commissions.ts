import {
  commissionStatus,
  csvPlain,
  csvText,
  type Money,
  toDecimalString,
} from "@dop/core";
import {
  affiliates,
  commissionAdjustments,
  commissions,
  type Database,
  ledgerEntries,
  programs,
  user,
} from "@dop/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { dateRange, type ExportFilter } from "./filters.ts";
import type { ExportPage, ExportPager } from "./stream.ts";

export const COMMISSION_COLUMNS = [
  "commission_id",
  "created_at",
  "customer_paid_at",
  "due_at",
  "status",
  "review",
  "review_reason",
  "affiliate_id",
  "affiliate_name",
  "affiliate_email",
  "program_id",
  "program_name",
  "stripe_customer_id",
  "stripe_invoice_id",
  "stripe_payment_intent_id",
  "sale_amount",
  "sale_amount_minor",
  "sale_currency",
  "earned_amount",
  "earned_amount_minor",
  "net_amount",
  "net_amount_minor",
  "adjustments_total",
  "adjustments_total_minor",
  "commission_currency",
  "livemode",
  // Added after the first release, so they go last.
  "provider",
  "provider_customer_id",
  "provider_payment_id",
];

const ledgerSum = sql<string>`(select coalesce(sum(${ledgerEntries.amount}), 0) from ${ledgerEntries} where ${ledgerEntries.commissionId} = ${commissions.id})`;
const manualSum = sql<string>`(select coalesce(sum(${commissionAdjustments.amount}), 0) from ${commissionAdjustments} where ${commissionAdjustments.commissionId} = ${commissions.id})`;

/** Decimal major units, then the exact minor-unit integer. */
const amounts = (m: Money) => [
  csvPlain(toDecimalString(m)),
  csvPlain(m.amount.toString()),
];

/**
 * The cursor is the last row's payment time in ISO 8601 to the microsecond
 * (a JS Date would round it) and its id, so pages follow the (workspace,
 * paid_at) index.
 */
function after(cursor: string | null) {
  if (!cursor) return undefined;
  const [paidAt, id] = cursor.split("|");
  return sql`(${commissions.paidAt}, ${commissions.id}) > (${paidAt}::timestamptz, ${id}::uuid)`;
}

/**
 * A workspace's commissions in the app's Stripe mode, oldest payment
 * first, with what each nets now and its hand adjustments.
 */
export function commissionPages(
  db: Database,
  input: ExportFilter & { workspaceId: string; livemode: boolean; now: Date },
): ExportPager {
  return async ({ after: cursor, size }): Promise<ExportPage> => {
    const found = await db
      .select({
        commission: commissions,
        cursor: sql<string>`to_char(${commissions.paidAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || ${commissions.id}::text`,
        programName: programs.name,
        name: user.name,
        email: user.email,
        net: ledgerSum,
        adjusted: manualSum,
      })
      .from(commissions)
      .innerJoin(affiliates, eq(affiliates.id, commissions.affiliateId))
      .innerJoin(user, eq(user.id, affiliates.userId))
      .innerJoin(programs, eq(programs.id, commissions.programId))
      .where(
        and(
          eq(commissions.workspaceId, input.workspaceId),
          eq(commissions.livemode, input.livemode),
          input.programId
            ? eq(commissions.programId, input.programId)
            : undefined,
          dateRange(commissions.paidAt, input),
          after(cursor),
        ),
      )
      .orderBy(asc(commissions.paidAt), asc(commissions.id))
      .limit(size);
    return {
      rows: found.map((row) => commissionRow(row, input.now)),
      last: found.length === size ? (found.at(-1)?.cursor ?? null) : null,
    };
  };
}

function commissionRow(
  row: {
    commission: typeof commissions.$inferSelect;
    programName: string;
    name: string;
    email: string;
    net: string;
    adjusted: string;
  },
  now: Date,
): string[] {
  const { commission: c } = row;
  const net = BigInt(row.net);
  const inCurrency = (amount: bigint) => ({ amount, currency: c.currency });
  return [
    csvPlain(c.id),
    csvPlain(c.createdAt.toISOString()),
    csvPlain(c.paidAt.toISOString()),
    csvPlain(c.dueAt.toISOString()),
    csvPlain(
      c.reassignedAt
        ? "reversed"
        : commissionStatus({ review: c.review, net, dueAt: c.dueAt, now }),
    ),
    csvPlain(c.review),
    csvText(c.reviewReason ?? ""),
    csvPlain(c.affiliateId),
    csvText(row.name),
    csvText(row.email),
    csvPlain(c.programId),
    csvText(row.programName),
    csvText(c.stripeCustomerId ?? ""),
    csvText(c.stripeInvoiceId ?? ""),
    csvText(c.stripePaymentIntentId ?? ""),
    ...amounts({ amount: c.paidAmount, currency: c.saleCurrency }),
    csvPlain(c.saleCurrency),
    ...amounts(inCurrency(c.amount)),
    ...amounts(inCurrency(net)),
    ...amounts(inCurrency(BigInt(row.adjusted))),
    csvPlain(c.currency),
    csvPlain(String(c.livemode)),
    csvPlain(c.provider),
    csvText(c.providerCustomerId ?? ""),
    csvText(c.providerPaymentId ?? ""),
  ];
}
