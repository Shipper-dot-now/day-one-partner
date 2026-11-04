import { z } from "zod";
import { firstPromoterLinks } from "../firstpromoter-links.ts";
import { normalizeSourceCustomer } from "../source-customers.ts";
import { discountCodeRecord } from "./discount-codes.ts";
import { firstpromoterCommissions } from "./provider-firstpromoter-commissions.ts";
import { firstpromoterLinkPage } from "./provider-firstpromoter-links.ts";
import { firstpromoterMetadataPage } from "./provider-firstpromoter-metadata.ts";
import { firstpromoterPayoutMethodPage } from "./provider-firstpromoter-payout-methods.ts";
import {
  optionalDate,
  safeSourceRows,
  sourceId,
  sourceRecords,
  sourceStatus,
} from "./provider-shared.ts";
import type {
  SourceAdapter,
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
  rewards_for_promoters: z.array(z.object({ reward_id: sourceId })).nullish(),
  promo_codes: z.array(z.string()).nullish(),
});
const cash = z.object({ cash: z.number().int().safe() });
/**
 * What FirstPromoter says the promoter is owed: approved, unpaid cash
 * (current_balance), and per campaign the part of it that's due, which it
 * calls camp_<id>_pending_balance (its dashboard's "Due").
 */
const balances = z
  .object({ current_balance: cash.nullish() })
  .catchall(z.unknown());

/** Each campaign's due figure, from FirstPromoter's camp_<id>_ keys. */
function dueByCampaign(reported: z.infer<typeof balances>) {
  const due: Record<string, number> = {};
  for (const [key, value] of Object.entries(reported)) {
    const campaignId = /^camp_([^_]+)_pending_balance$/.exec(key)?.[1];
    const parsed = cash.safeParse(value);
    if (campaignId && parsed.success) due[campaignId] = parsed.data.cash;
  }
  return due;
}
const promoter = z.object({
  id: sourceId,
  email: z.string(),
  name: z.string(),
  promoter_campaigns: z.array(enrollment),
  is_customized: z.boolean().optional(),
  archived_at: optionalDate,
  balances: balances.nullish(),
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
/**
 * The rewards this membership earns under, compared with its campaign's at
 * prepare (firstpromoter-overrides.ts): FirstPromoter doesn't always mark a
 * membership customized when it earns under another reward.
 */
function membershipRewards(
  p: z.infer<typeof promoter>,
  m: z.infer<typeof enrollment>,
): SourceRecord[] {
  if (!m.rewards_for_promoters) return [];
  return [
    {
      kind: "configuration",
      id: `membership:${p.id}:${m.campaign_id}`,
      programId: m.campaign_id,
      original: {
        promoter_id: p.id,
        reward_ids: m.rewards_for_promoters.map((r) => r.reward_id),
      },
      issues: [],
    },
  ];
}

/**
 * FirstPromoter's own figure for what the promoter is owed, which the
 * commissions must add up to before any balance imports (reconcile.ts).
 * Null when it didn't report balances at all; no current balance is zero.
 */
function promoterBalance(p: z.infer<typeof promoter>): SourceRecord {
  return {
    kind: "configuration",
    id: `balance:${p.id}`,
    programId: "account",
    original: {
      promoter_id: p.id,
      current_balance: p.balances
        ? (p.balances.current_balance?.cash ?? 0)
        : null,
      due_by_campaign: p.balances ? dueByCampaign(p.balances) : null,
    },
    issues: [],
  };
}

function enrollmentRecords(
  p: z.infer<typeof promoter>,
  m: z.infer<typeof enrollment>,
): SourceRecord[] {
  const links = enrollmentLinks(m);
  return [
    ...membershipRewards(p, m),
    ...[...new Set(m.promo_codes ?? [])].map((code) =>
      discountCodeRecord({ promoterId: p.id, code, programId: m.campaign_id }),
    ),
    sourceProgram(
      m.campaign_id,
      m.campaign?.name ?? `FirstPromoter campaign ${m.campaign_id}`,
    ),
    {
      kind: "promoter",
      id: p.id,
      programId: m.campaign_id,
      ...(p.archived_at && { archived: true as const }),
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
        return [
          promoterBalance(p),
          ...p.promoter_campaigns.flatMap((m) => enrollmentRecords(p, m)),
        ];
      }),
    );
}
/** FirstPromoter leaves archived promoters out of its list unless asked. */
const PROMOTER_LISTS = ["promoters", "archived_promoters"];

async function readPage({ task, request }: SourcePageInput) {
  if (task.resource === "links")
    return firstpromoterLinkPage({ task, request });
  if (task.resource === "payout_methods")
    return firstpromoterPayoutMethodPage({ task, request });
  if (["campaigns", "rewards", "payouts"].includes(task.resource))
    return firstpromoterMetadataPage({ task, request });
  const isPromoters = PROMOTER_LISTS.includes(task.resource);
  const { body } = await request(
    `/${isPromoters ? "promoters" : task.resource}`,
    {
      page: task.cursor ?? "1",
      per_page: "100",
      ...(task.resource === "archived_promoters" && {
        "filters[archived]": "true",
      }),
      // Oldest first, so commissions added during the scan land on later
      // pages instead of pushing earlier ones past us.
      ...(task.resource === "commissions" && {
        "sorting[created_at]": "asc",
      }),
    },
  );
  let records: SourceRecord[];
  let length: number;
  if (isPromoters) {
    records = promoters(body);
    length = z.object({ data: z.array(z.json()) }).parse(body).data.length;
  } else {
    const rows = safeSourceRows(body);
    length = rows.length;
    if (task.resource === "referrals")
      records = rows.flatMap((row) =>
        sourceRecords("referral", row, () => {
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
        }),
      );
    else records = firstpromoterCommissions(body);
  }
  const tasks = isPromoters
    ? z
        .object({ data: z.array(z.object({ id: sourceId.optional() })) })
        .parse(body)
        .data.flatMap((p) =>
          p.id
            ? [
                {
                  resource: "links",
                  parentId: p.id,
                  cursor: null,
                },
              ]
            : [],
        )
    : [];
  return {
    records,
    tasks,
    next: length
      ? { ...task, cursor: String(Number(task.cursor ?? "1") + 1) }
      : null,
  };
}
export const firstpromoterAdapter: SourceAdapter = {
  source: "firstpromoter",
  initialTasks: [
    "campaigns",
    "rewards",
    "payouts",
    "promoters",
    "archived_promoters",
    "referrals",
    "commissions",
  ].map((resource) => ({ resource, cursor: null })),
  readPage,
};
