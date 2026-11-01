import { TRACKING_PARAMETERS } from "@dop/core";
import type { MigrationRawRow } from "@dop/db";
import { z } from "zod";
import { MigrationConflict } from "../records.ts";
import {
  date,
  optionalDate,
  sourceRecords,
  sourceStatus,
} from "./provider-shared.ts";
import type {
  SourceAdapter,
  SourceCommission,
  SourcePageInput,
  SourceRecord,
  SourceTask,
} from "./types.ts";

const text = z.string().nullable();
const partner = z.object({
  id: z.string(),
  email: z.string(),
  first_name: text,
  last_name: text,
  status: z.string(),
  group_id: text,
  program_id: text,
});
const customer = z.object({
  id: z.string(),
  customer_id: text,
  email: text,
  name: text,
  status: text,
  partner_id: text,
  program_id: text,
  link_id: text,
  created_at: date,
  lead_at: optionalDate,
  active_at: optionalDate,
});
const commission = z.object({
  id: z.string(),
  amount: text,
  currency: text,
  status: text,
  partner_id: text,
  customer_id: text,
  program_id: text,
  transaction_id: text,
  payout_id: text,
  created_at: date,
  scheduled_approval_date: optionalDate,
});
function configuration(resource: string, row: MigrationRawRow): SourceRecord[] {
  return [
    {
      kind: "configuration",
      id: `${resource}:${z.string().parse(row.id)}`,
      programId: String(row.program_id ?? row.id),
      original: row,
      issues: [],
    },
  ];
}
function recordsFor(resource: string, row: MigrationRawRow): SourceRecord[] {
  if (resource === "programs" || resource === "flows")
    return configuration(resource, row);
  const readers: Record<string, (r: MigrationRawRow) => SourceRecord[]> = {
    groups,
    partners,
    customers,
    links,
    commissions,
  };
  const read = readers[resource];
  if (!read) throw new Error("Unsupported source resource");
  return read(row);
}
function groups(row: MigrationRawRow): SourceRecord[] {
  const r = z
    .object({ id: z.string(), name: text, website_url: text })
    .parse(row);
  return [
    {
      kind: "program",
      id: r.id,
      name: r.name ?? "Tolt affiliate group",
      original: row,
      websiteUrl: r.website_url,
      rule: null,
      issues: [
        "Tolt flow conditions and group rewards need a matching destination program. Confirm the same commission, hold period and attribution terms.",
      ],
    },
  ];
}

function partners(row: MigrationRawRow): SourceRecord[] {
  const r = partner.parse(row);
  return [
    {
      kind: "promoter",
      id: r.id,
      programId: r.group_id ?? r.program_id ?? "",
      promoter: {
        email: r.email.toLowerCase(),
        name: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.email,
        status: sourceStatus(r.status),
        codes: [],
        links: [],
      },
      issues: r.group_id
        ? []
        : [
            "This partner has no source group, so its reward terms need confirmation.",
          ],
    },
  ];
}

function customers(row: MigrationRawRow): SourceRecord[] {
  const r = customer.parse(row);
  return [
    {
      kind: "customer",
      id: r.id,
      programId: r.program_id ?? "",
      profile: {
        recordType: "source_customer",
        original: row,
        id: r.id,
        email: r.email,
        uid: r.customer_id,
        name: r.name,
        promoterId: r.partner_id,
        promoterEmail: null,
        refToken: null,
        campaign: r.program_id,
        state: r.status,
        referredAt: r.lead_at ?? r.created_at,
        customerSince: r.active_at ?? null,
        cancelledAt: null,
        expiresAt: null,
        stripeCustomerId: /^cus_[A-Za-z0-9]+$/.test(r.customer_id ?? "")
          ? r.customer_id
          : null,
        stripeAccountId: null,
        requiresReview: false,
      },
      issues: [],
    },
  ];
}

const readable = (param: string) =>
  (TRACKING_PARAMETERS as readonly string[]).includes(param);

function linkIssues(r: { param: string | null; campaign_id: string | null }) {
  return [
    ...(r.campaign_id
      ? [
          "This is a campaign-managed link. Confirm its redirect before retiring Tolt.",
        ]
      : []),
    ...(r.param && !readable(r.param)
      ? [
          `This link uses ?${r.param}=, which the tracking script doesn't read, so it would stop crediting. Point it at ?via= or set data-referral-param="${r.param}" on the script.`,
        ]
      : []),
  ];
}

function links(row: MigrationRawRow): SourceRecord[] {
  const r = z
    .object({
      id: z.string(),
      value: text,
      param: text,
      status: text.optional(),
      partner_id: text,
      program_id: text,
      campaign_id: text,
    })
    .parse(row);
  // A disabled link credits nobody in Tolt; it mustn't start again here.
  if (r.status && r.status !== "active") return [];
  return [
    {
      kind: "link",
      id: r.id,
      programId: r.program_id ?? "",
      promoterId: r.partner_id ?? "",
      code: r.value,
      ...(r.param ? { parameter: r.param } : {}),
      url: "",
      issues: linkIssues(r),
    },
  ];
}

function commissions(row: MigrationRawRow): SourceRecord[] {
  const r = commission.parse(row);
  const statuses: Record<string, SourceCommission["status"]> = {
    approved: "payable",
    pending: "held",
    paid: "paid",
    rejected: "excluded",
    // An unpaid commission whose sale was refunded; its amount is 0.
    refunded: "excluded",
  };
  // Tolt has no payout API: a paid commission is settled, but an unpaid one
  // already in a payout run may be about to be paid there.
  const inPayoutRun = Boolean(r.payout_id) && r.status !== "paid";
  const status = inPayoutRun
    ? "unknown"
    : (statuses[r.status ?? ""] ?? "unknown");
  return [
    {
      kind: "commission",
      id: r.id,
      programId: r.program_id ?? "",
      promoterId: r.partner_id ?? "",
      customerId: r.customer_id,
      paymentId: r.transaction_id,
      paidAt: null,
      createdAt: r.created_at,
      amount: r.amount,
      currency: r.currency?.toUpperCase() ?? null,
      dueAt: r.scheduled_approval_date ?? null,
      countsForHistory: null,
      status,
      issues: inPayoutRun
        ? [
            "This commission is in a Tolt payout that hasn't been paid. Reconcile its payment status before importing a balance.",
          ]
        : [],
    },
  ];
}
async function readPage({ task, request }: SourcePageInput) {
  if (task.resource === "link") {
    const { body } = await request(
      `/links/${encodeURIComponent(task.parentId ?? "")}`,
    );
    const row = z
      .object({ data: z.record(z.string(), z.json()) })
      .parse(body).data;
    return { records: sourceRecords("links", row, links), next: null };
  }
  const query: Record<string, string> = {
    limit: "100",
    sort: "created_at",
    order: "asc",
  };
  if (task.cursor) query.starting_after = task.cursor;
  const { body } = await request(`/${task.resource}`, query);
  const page = z
    .object({
      data: z.array(z.record(z.string(), z.json())),
      has_more: z.boolean(),
      next_cursor: z.string().nullable(),
    })
    .parse(body);
  if (page.has_more && !page.next_cursor)
    throw new MigrationConflict(
      "Tolt said more records follow but gave no cursor to read them. Retry, or use exports.",
    );
  return {
    tasks: task.resource === "customers" ? customerLinkTasks(page.data) : [],
    records: page.data.flatMap((row) =>
      sourceRecords(task.resource, row, (record) =>
        recordsFor(task.resource, record),
      ),
    ),
    next:
      page.has_more && page.next_cursor
        ? { ...task, cursor: page.next_cursor }
        : null,
  };
}

/**
 * Campaign links aren't in Tolt's link list, so each customer's link is read
 * on its own, once per link however many customers share it.
 */
function customerLinkTasks(rows: MigrationRawRow[]): SourceTask[] {
  const ids = new Set(
    rows.flatMap((row) =>
      typeof row.link_id === "string" ? [row.link_id] : [],
    ),
  );
  return [...ids].map((parentId) => ({
    resource: "link",
    parentId,
    cursor: null,
  }));
}

export const toltAdapter: SourceAdapter = {
  source: "tolt",
  initialTasks: [
    "programs",
    "groups",
    "flows",
    "partners",
    "links",
    "customers",
    "commissions",
  ].map((resource) => ({ resource, cursor: null })),
  readPage,
};
