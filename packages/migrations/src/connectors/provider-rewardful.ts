import type { MigrationRawRow } from "@dop/db";
import { z } from "zod";
import { normalizeSourceCustomer } from "../source-customers.ts";
import { discountCodeRecord } from "./discount-codes.ts";
import {
  date,
  optionalDate,
  safeSourceRows,
  sourceId,
  sourceRecords,
  sourceStatus,
} from "./provider-shared.ts";
import { program } from "./rewardful-campaigns.ts";
import type {
  SourceAdapter,
  SourceCommission,
  SourcePageInput,
  SourcePayout,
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
  // Set only when they differ from `email`; the confirmations say whether
  // the affiliate set PayPal or Wise up at all.
  paypal_email: z.string().nullish(),
  paypal_email_confirmed_at: optionalDate,
  wise_email: z.string().nullish(),
  wise_email_confirmed_at: optionalDate,
});
/**
 * Where the affiliate confirmed they're paid in Rewardful, PayPal first.
 * Rewardful leaves the PayPal or Wise email empty when it's their login email.
 */
function payoutDetails(r: z.infer<typeof affiliate>) {
  if (r.paypal_email_confirmed_at)
    return { method: "paypal" as const, email: r.paypal_email ?? r.email };
  if (r.wise_email_confirmed_at)
    return { method: "wise" as const, email: r.wise_email ?? r.email };
  return undefined;
}

/** An affiliate's discount code; archived ones are left behind. */
function coupon(row: MigrationRawRow): SourceRecord[] {
  const r = z
    .object({
      affiliate_id: sourceId,
      token: z.string(),
      archived: z.boolean().nullish(),
    })
    .parse(row);
  return r.archived
    ? []
    : [discountCodeRecord({ promoterId: r.affiliate_id, code: r.token })];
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
  if (resource === "affiliate_coupons") return coupon(row);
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
    "affiliate_coupons",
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
