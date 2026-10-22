import { z } from "zod";
import { firstPromoterLinks } from "../firstpromoter-links.ts";
import { normalizeSourceCustomer } from "../source-customers.ts";
import {
  optionalDate,
  safeSourceRows,
  sourceId,
  sourceRecords,
  sourceStatus,
} from "./provider-shared.ts";
import type {
  SourceAdapter,
  SourceCommission,
  SourcePageInput,
  SourceProgram,
  SourceRecord,
} from "./types.ts";

const programIssue =
  "FirstPromoter's API omits attribution, hold-period or reward currency settings. Confirm a destination program with the same terms.";
const campaign = z.object({ id: sourceId, name: z.string() });
const enrollment = z.object({
  id: sourceId,
  campaign_id: sourceId,
  promoter_id: sourceId,
  state: z.string().optional(),
  ref_token: z.string().nullable().optional(),
  ref_link: z.string().nullable().optional(),
  campaign: campaign.optional(),
  promoter_rewards_customized: z.boolean().optional(),
});
const promoter = z.object({
  id: sourceId,
  email: z.string(),
  name: z.string(),
  promoter_campaigns: z.array(enrollment),
  is_customized: z.boolean().optional(),
  archived_at: optionalDate,
});
function sourceProgram(id: string, name: string): SourceProgram {
  return {
    kind: "program",
    id,
    name,
    websiteUrl: null,
    rule: null,
    issues: [programIssue],
  };
}
function enrollmentLinks(m: z.infer<typeof enrollment>) {
  if (m.ref_link)
    return firstPromoterLinks({ default_referral_link: m.ref_link });
  return { codes: m.ref_token ? [m.ref_token] : [], urls: [] };
}
function enrollmentRecords(
  p: z.infer<typeof promoter>,
  m: z.infer<typeof enrollment>,
): SourceRecord[] {
  const links = enrollmentLinks(m);
  return [
    sourceProgram(
      m.campaign_id,
      m.campaign?.name ?? `FirstPromoter campaign ${m.campaign_id}`,
    ),
    {
      kind: "promoter",
      id: p.id,
      programId: m.campaign_id,
      promoter: {
        email: p.email.toLowerCase(),
        name: p.name || p.email,
        status: p.archived_at
          ? "suspended"
          : sourceStatus(m.state ?? "pending"),
        codes: links?.codes ?? [],
        links: links?.urls ?? [],
      },
      issues:
        p.is_customized || m.promoter_rewards_customized
          ? [
              "This promoter has customized source rewards. Confirm an equivalent program before activation.",
            ]
          : [],
    },
  ];
}
function promoters(body: unknown): SourceRecord[] {
  return z
    .object({ data: z.array(z.record(z.string(), z.json())) })
    .parse(body)
    .data.flatMap((row) =>
      sourceRecords("promoter", row, () => {
        const p = promoter.parse(row);
        return p.promoter_campaigns.flatMap((m) => enrollmentRecords(p, m));
      }),
    );
}
const commission = z.object({
  id: sourceId,
  promoter_campaign: z.object({ campaign_id: sourceId, promoter_id: sourceId }),
  referral: z.object({ id: sourceId }).nullable(),
  event_id: z.string().nullable(),
  commission_type: z.string(),
  status: z.string(),
  is_paid: z.boolean(),
  amount: z.number().int().safe(),
  unit: z.string(),
  created_at: z.string(),
  tier: z.number().optional(),
  is_split: z.boolean().optional(),
});
function commissionStatus(
  r: z.infer<typeof commission>,
): SourceCommission["status"] {
  if (r.is_paid) return "paid";
  return r.status === "denied" ? "excluded" : "unknown";
}
function commissions(body: unknown): SourceCommission[] {
  return z
    .array(commission)
    .parse(body)
    .map((r) => ({
      kind: "commission",
      id: r.id,
      programId: r.promoter_campaign.campaign_id,
      promoterId: r.promoter_campaign.promoter_id,
      customerId: r.referral?.id ?? null,
      paymentId: r.event_id,
      paidAt: null,
      countsForHistory: null,
      amount: String(r.amount),
      currency: null,
      status: commissionStatus(r),
      issues:
        !r.is_paid && r.status !== "denied"
          ? [
              "FirstPromoter does not supply commission currency or enough payout reconciliation data. Confirm the unpaid balance from its payout report.",
            ]
          : [],
    }));
}
async function readPage({ task, request }: SourcePageInput) {
  const { body } = await request(`/${task.resource}`, {
    page: task.cursor ?? "1",
    per_page: "50",
  });
  let records: SourceRecord[];
  let length: number;
  if (task.resource === "promoters") {
    records = promoters(body);
    length = z.object({ data: z.array(z.json()) }).parse(body).data.length;
  } else {
    const rows = safeSourceRows(body);
    length = rows.length;
    if (task.resource === "referrals")
      records = rows.flatMap((row) => {
        const profile = normalizeSourceCustomer({
          source: "firstpromoter",
          row,
          mapping: {},
          index: 0,
        });
        const m = z
          .object({
            promoter_campaign: z.object({
              campaign_id: sourceId,
              campaign: campaign.optional(),
            }),
          })
          .parse(row).promoter_campaign;
        return [
          sourceProgram(
            m.campaign_id,
            m.campaign?.name ?? `FirstPromoter campaign ${m.campaign_id}`,
          ),
          {
            kind: "customer" as const,
            id: profile.id,
            programId: m.campaign_id,
            profile,
            issues: [],
          },
        ];
      });
    else records = commissions(body);
  }
  return {
    records,
    next: length
      ? { ...task, cursor: String(Number(task.cursor ?? "1") + 1) }
      : null,
  };
}
export const firstpromoterAdapter: SourceAdapter = {
  source: "firstpromoter",
  initialTasks: ["promoters", "referrals", "commissions"].map((resource) => ({
    resource,
    cursor: null,
  })),
  readPage,
};
