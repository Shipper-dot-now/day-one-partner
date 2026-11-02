import { normalizeTrackingCode } from "@dop/core";
import type { MigrationRawRow } from "@dop/db";
import { z } from "zod";
import { discountCodeRecord } from "./discount-codes.ts";
import {
  type DubCommission,
  type DubCustomer,
  type DubPartner,
  dubCommission,
  dubCustomer,
  dubDiscountCode,
  dubPartner,
} from "./provider-dub-wire.ts";
import { sourceRecords } from "./provider-shared.ts";
import type {
  SourceAdapter,
  SourceCommission,
  SourceCustomer,
  SourcePageInput,
  SourcePromoter,
  SourceRecord,
  SourceTask,
} from "./types.ts";

const ruleIssue =
  "Dub's public API does not expose reward definitions. Confirm the program's commission rules before switching.";

/** What decides a partner's pay in Dub, compared across the program at prepare (dub-groups.ts). */
function rewardGroup(row: DubPartner): string {
  return [
    row.groupId,
    row.saleRewardId,
    row.leadRewardId,
    row.clickRewardId,
    row.referralRewardId,
    row.customRewardId,
  ]
    .map((id) => id ?? "")
    .join("|");
}
function partnerRecords(row: DubPartner): SourceRecord[] {
  const issues = row.email ? [] : ["This partner has no email address."];
  const statuses: Record<string, SourcePromoter["promoter"]["status"]> = {
    approved: "approved",
    pending: "pending",
    invited: "pending",
    rejected: "rejected",
    declined: "rejected",
    deactivated: "suspended",
    banned: "suspended",
    archived: "suspended",
  };
  const status = statuses[row.status] ?? "suspended";
  if (!statuses[row.status])
    issues.push("This partner's source status needs review.");
  return [
    {
      kind: "program",
      id: row.programId,
      name: "Dub partner program",
      websiteUrl: null,
      rule: null,
      issues: [ruleIssue],
    },
    {
      kind: "promoter",
      id: row.partnerId,
      programId: row.programId,
      ...(row.status === "archived" && { archived: true as const }),
      promoter: {
        email: row.email ?? "",
        name: row.name,
        status,
        codes: [],
        links: [],
        ...(row.defaultPayoutMethod === "paypal" &&
          row.paypalEmail && {
            payout: { method: "paypal" as const, email: row.paypalEmail },
          }),
      },
      issues,
    },
    {
      kind: "configuration",
      id: `rewards:${row.partnerId}`,
      programId: row.programId,
      original: { partner_id: row.partnerId, group: rewardGroup(row) },
      issues: [],
    },
    ...(row.links ?? []).map((link) => ({
      kind: "link" as const,
      id: link.id,
      programId: row.programId,
      promoterId: row.partnerId,
      // Stored lowercase, as visitors' codes are matched; null if unusable.
      code: normalizeTrackingCode(link.key),
      url: link.shortLink,
      issues: [
        "Keep this Dub short link active or configure its redirect before retiring Dub.",
      ],
    })),
  ];
}
function customerRecord(
  row: DubCustomer,
  original: MigrationRawRow,
): SourceCustomer {
  const stripeCustomerId = /^cus_[A-Za-z0-9]+$/.test(row.stripeCustomerId ?? "")
    ? (row.stripeCustomerId ?? null)
    : null;
  const programId = row.programId ?? row.link?.programId ?? "";
  const issues: string[] = [];
  if (!programId) issues.push("This customer has no source program.");
  return {
    kind: "customer",
    id: row.id,
    programId,
    issues,
    profile: {
      recordType: "source_customer",
      original,
      id: row.id,
      email: row.email ?? null,
      uid: row.externalId,
      name: row.name ?? null,
      promoterId: row.partner?.id ?? null,
      promoterEmail: row.partner?.email ?? null,
      refToken: row.link?.key ?? null,
      campaign: programId || null,
      state: null,
      referredAt: row.createdAt,
      customerSince: row.firstSaleAt ?? null,
      cancelledAt: row.subscriptionCanceledAt ?? null,
      expiresAt: null,
      stripeCustomerId,
      stripeAccountId: null,
      requiresReview: issues.length > 0,
    },
  };
}
function commissionRecord(row: DubCommission): SourceCommission {
  const statuses: Record<string, SourceCommission["status"]> = {
    pending: "held",
    processed: "unknown",
    paid: "paid",
    hold: "held",
    refunded: "excluded",
    duplicate: "excluded",
    fraud: "excluded",
    canceled: "excluded",
  };
  const amount = Number.isSafeInteger(row.earnings)
    ? String(row.earnings)
    : null;
  const issues =
    amount === null
      ? ["The commission amount is not a safe integer in minor units."]
      : [];
  if (row.status === "processed")
    issues.push(
      "This commission is already assigned to a Dub payout. Reconcile it before importing a balance.",
    );
  if (!statuses[row.status])
    issues.push("This commission's payment status needs review.");
  return {
    kind: "commission",
    id: row.id,
    programId: "",
    promoterId: row.partner.id,
    customerId: row.customer?.id ?? null,
    paymentId: row.type === "sale" ? (row.invoiceId ?? null) : null,
    paidAt: row.paidAt,
    createdAt: row.createdAt,
    amount,
    currency: /^[A-Za-z]{3}$/.test(row.currency)
      ? row.currency.toUpperCase()
      : null,
    status: row.paidAt ? "paid" : (statuses[row.status] ?? "unknown"),
    issues,
  };
}
/** Lists Dub pages by number; the rest by cursor. */
const PAGED = ["partners", "discount-codes"];

function query(task: SourceTask) {
  const result: Record<string, string> = {
    pageSize: "100",
    sortBy: "createdAt",
    sortOrder: "asc",
  };
  if (PAGED.includes(task.resource)) result.page = task.cursor ?? "1";
  else if (task.cursor) result.startingAfter = task.cursor;
  if (task.resource === "customers") result.includeExpandedFields = "true";
  return result;
}
async function readPage({ task, request }: SourcePageInput) {
  const raw = z
    .array(z.record(z.string(), z.json()))
    .parse((await request(`/${task.resource}`, query(task))).body);
  let records: SourceRecord[];
  if (task.resource === "partners")
    records = raw.flatMap((row) =>
      sourceRecords("partner", row, (record) =>
        partnerRecords(dubPartner.parse(record)),
      ),
    );
  else if (task.resource === "customers")
    records = raw.flatMap((row) =>
      sourceRecords("customer", row, (record) => [
        customerRecord(dubCustomer.parse(record), record),
      ]),
    );
  else if (task.resource === "discount-codes")
    records = raw.flatMap((row) =>
      sourceRecords("discount-code", row, (record) => {
        const r = dubDiscountCode.parse(record);
        return r.disabledAt
          ? []
          : [discountCodeRecord({ promoterId: r.partnerId, code: r.code })];
      }),
    );
  else if (task.resource === "commissions")
    records = raw.flatMap((row) =>
      sourceRecords("commission", row, (record) => [
        commissionRecord(dubCommission.parse(record)),
      ]),
    );
  else throw new Error("Unsupported Dub migration resource.");
  let cursor: string | null = null;
  if (raw.length === 100) {
    cursor = PAGED.includes(task.resource)
      ? String(Number(task.cursor ?? "1") + 1)
      : z.string().parse(raw.at(-1)?.id);
  }
  return { records, next: cursor ? { ...task, cursor } : null };
}
export const dubAdapter: SourceAdapter = {
  source: "dub",
  initialTasks: ["partners", "customers", "commissions", "discount-codes"].map(
    (resource) => ({
      resource,
      cursor: null,
    }),
  ),
  readPage,
};
