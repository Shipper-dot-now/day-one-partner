import type { MigrationRawRow } from "@dop/db";
import { z } from "zod";
import { normalizeSourceCustomer } from "../source-customers.ts";
import {
  date,
  optionalDate,
  percentageBasisPoints,
  safeSourceRows,
  sourceId,
  sourceRecords,
  sourceStatus,
} from "./provider-shared.ts";
import type {
  SourceAdapter,
  SourceCommission,
  SourcePageInput,
  SourcePayout,
  SourceProgram,
  SourceRecord,
} from "./types.ts";

const affiliate = z.object({
  id: sourceId,
  email: z.string(),
  first_name: z.string().nullable().optional(),
  last_name: z.string().nullable().optional(),
  state: z.string(),
  campaign: z.object({ id: sourceId }),
  links: z
    .array(z.object({ id: sourceId, token: z.string(), url: z.string() }))
    .optional(),
  paypal_email: z.string().nullish(),
  paypal_email_confirmed_at: optionalDate,
  wise_email: z.string().nullish(),
  wise_email_confirmed_at: optionalDate,
});
const campaign = z.object({
  id: sourceId,
  name: z.string(),
  url: z.string(),
  reward_type: z.string(),
  commission_percent: z.number().nullable().optional(),
  commission_amount_cents: z.number().int().safe().nullable().optional(),
  commission_amount_currency: z.string().nullable().optional(),
  max_commissions: z.number().int().nullable(),
  max_commission_period_months: z.number().int().nullable(),
  days_before_referrals_expire: z.number().int(),
  days_until_commissions_are_due: z.number().int(),
  parameter_type: z.string(),
  attribution: z.enum(["first_click", "last_click"]).optional(),
});
function campaignDuration(
  r: z.infer<typeof campaign>,
): "once" | "months" | "lifetime" {
  if (r.max_commissions === 1) return "once";
  return r.max_commission_period_months ? "months" : "lifetime";
}

/**
 * A cap on commissions per customer that a supported rule can't express.
 * Rewardful stops at whichever limit comes first, so with at most one
 * payment a month a cap of at least as many payments as months never binds:
 * "12 payments within 12 months" is "12 months".
 */
function unsupportedCap(r: z.infer<typeof campaign>): boolean {
  const cap = r.max_commissions;
  if (!cap || cap === 1) return false;
  const months = r.max_commission_period_months;
  return !months || cap < months;
}
function program(row: MigrationRawRow): SourceProgram {
  const r = campaign.parse(row);
  const issues = [];
  if (!r.attribution)
    issues.push(
      "Rewardful does not expose whether this campaign credits the first or last click. Confirm it from the campaign's settings in Rewardful.",
    );
  if (r.parameter_type !== "query")
    issues.push(
      "This campaign uses fragment tracking, which needs a tracking integration change.",
    );
  if (unsupportedCap(r))
    issues.push(
      "This campaign limits the number of commissions per customer, which requires an equivalent supported reward rule.",
    );
  if (
    r.reward_type === "percent" &&
    percentageBasisPoints(r.commission_percent) === null
  )
    issues.push(
      "This campaign percentage cannot be represented exactly by a supported reward rule.",
    );
  if (!["percent", "amount"].includes(r.reward_type))
    issues.push("This campaign has a reward type that needs review.");
  return {
    kind: "program",
    id: r.id,
    name: r.name,
    websiteUrl: r.url,
    issues,
    rule: campaignRule(r, issues),
  };
}
function campaignRule(
  r: z.infer<typeof campaign>,
  issues: string[],
): SourceProgram["rule"] {
  const duration = campaignDuration(r);
  const basisPoints = percentageBasisPoints(r.commission_percent);
  const amount = r.commission_amount_cents?.toString() ?? null;
  if (issues.some((issue) => !issue.startsWith("Rewardful does not expose")))
    return null;
  return {
    commissionType: r.reward_type === "percent" ? "percentage" : "flat",
    basisPoints: r.reward_type === "percent" ? basisPoints : null,
    amount: r.reward_type === "amount" ? amount : null,
    currency:
      r.reward_type === "amount"
        ? (r.commission_amount_currency?.toUpperCase() ?? null)
        : null,
    duration,
    months: duration === "months" ? r.max_commission_period_months : null,
    cookieDays: r.days_before_referrals_expire,
    holdDays: r.days_until_commissions_are_due,
    attribution: r.attribution ?? null,
  };
}

/** Where the affiliate confirmed they're paid in Rewardful; PayPal first. */
function payoutDetails(r: z.infer<typeof affiliate>) {
  if (r.paypal_email && r.paypal_email_confirmed_at)
    return { method: "paypal" as const, email: r.paypal_email };
  if (r.wise_email && r.wise_email_confirmed_at)
    return { method: "wise" as const, email: r.wise_email };
  return undefined;
}

function promoters(row: MigrationRawRow): SourceRecord[] {
  const r = affiliate.parse(row);
  const payout = payoutDetails(r);
  return [
    {
      kind: "promoter",
      id: r.id,
      programId: r.campaign.id,
      promoter: {
        email: r.email.toLowerCase(),
        name: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.email,
        status: sourceStatus(r.state),
        codes: (r.links ?? []).map((l) => l.token),
        links: (r.links ?? []).map((l) => l.url),
        ...(payout && { payout }),
      },
      issues: [],
    },
  ];
}
const commission = z.object({
  id: sourceId,
  amount: z.number().int().safe(),
  currency: z.string(),
  state: z.string(),
  paid_at: optionalDate,
  due_at: date,
  campaign: z.object({ id: sourceId }),
  sale: z.object({
    id: sourceId,
    charged_at: date,
    stripe_charge_id: z.string().nullable().optional(),
    affiliate: z.object({ id: sourceId }),
    referral: z.object({ id: sourceId }),
  }),
});
function commissionRecord(row: MigrationRawRow): SourceCommission {
  const r = commission.parse(row);
  const statuses: Record<string, SourceCommission["status"]> = {
    pending: "held",
    due: "payable",
    paid: "paid",
    voided: "excluded",
  };
  return {
    kind: "commission",
    id: r.id,
    programId: r.campaign.id,
    promoterId: r.sale.affiliate.id,
    customerId: r.sale.referral.id,
    paymentId: r.sale.stripe_charge_id ?? r.sale.id,
    paidAt: r.sale.charged_at,
    createdAt: r.sale.charged_at,
    dueAt: r.due_at,
    countsForHistory: true,
    amount: String(r.amount),
    currency: r.currency.toUpperCase(),
    status: r.paid_at ? "paid" : (statuses[r.state] ?? "unknown"),
    issues: statuses[r.state]
      ? []
      : ["This commission has an unrecognized source status."],
  };
}
function payoutRecord(row: MigrationRawRow): SourcePayout {
  const r = z
    .object({
      id: sourceId,
      state: z.string(),
      paid_at: optionalDate,
      affiliate: z.object({ id: sourceId }),
      commissions: z.array(z.object({ id: sourceId })),
    })
    .parse(row);
  let status: SourcePayout["status"] = "unknown";
  if (["pending", "due"].includes(r.state)) status = "unpaid";
  if (r.state === "processing") status = "processing";
  if (r.paid_at || r.state === "paid") status = "paid";
  return {
    kind: "payout",
    id: r.id,
    programId: "",
    promoterId: r.affiliate.id,
    commissionIds: r.commissions.map((c) => c.id),
    status,
    issues: [],
  };
}
function rewardfulRecord(
  resource: string,
  row: MigrationRawRow,
): SourceRecord[] {
  if (resource === "campaigns") return [program(row)];
  if (resource === "affiliates") return promoters(row);
  if (resource === "commissions") return [commissionRecord(row)];
  if (resource === "payouts") return [payoutRecord(row)];
  const profile = normalizeSourceCustomer({
    source: "rewardful",
    row,
    mapping: {},
    index: 0,
  });
  const ref = z
    .object({ affiliate: z.object({ campaign: z.object({ id: sourceId }) }) })
    .parse(row);
  return [
    {
      kind: "customer",
      id: profile.id,
      programId: ref.affiliate.campaign.id,
      profile: {
        ...profile,
        campaign: ref.affiliate.campaign.id,
        expiresAt:
          profile.stripeCustomerId &&
          ["lead", "conversion"].includes(profile.state ?? "")
            ? null
            : profile.expiresAt,
      },
      issues: [],
    },
  ];
}
async function readPage({ task, request }: SourcePageInput) {
  const { body } = await request(`/${task.resource}`, {
    page: task.cursor ?? "1",
    limit: "100",
    ...rewardfulExpansions(task.resource),
    // Visitors never became customers and their cookies can't be carried
    // over; an account can have hundreds of thousands of them.
    ...(task.resource === "referrals" && {
      "conversion_state[]": ["lead", "conversion"],
    }),
  });
  const page = z
    .object({
      data: z.array(z.record(z.string(), z.json())),
      pagination: z.object({
        next_page: z.number().int().nullable().optional(),
      }),
    })
    .parse(body);
  const rows = safeSourceRows(page.data);
  const records = rows.flatMap((row) =>
    sourceRecords(task.resource, row, (record) =>
      rewardfulRecord(task.resource, record),
    ),
  );
  return {
    records,
    next: page.pagination.next_page
      ? { ...task, cursor: String(page.pagination.next_page) }
      : null,
  };
}
export const rewardfulAdapter: SourceAdapter = {
  source: "rewardful",
  initialTasks: [
    "campaigns",
    "affiliates",
    "referrals",
    "commissions",
    "payouts",
  ].map((resource) => ({ resource, cursor: null })),
  readPage,
};

function rewardfulExpansions(resource: string): Record<string, string[]> {
  const expansions: Record<string, string[]> = {
    affiliates: ["campaign", "links"],
    referrals: ["affiliate"],
    commissions: ["sale", "campaign"],
    payouts: ["affiliate", "commissions"],
  };
  return expansions[resource] ? { "expand[]": expansions[resource] } : {};
}
