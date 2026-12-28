import type { ReportDimension, ReportRange } from "@dop/core";
import { clicks, commissions, referrals } from "@dop/db";
import { and, eq, gte, lt, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/** Whose numbers, in which Stripe mode, over which local days. */
export type ReportQuery = {
  workspaceId: string;
  programId?: string | undefined;
  livemode: boolean;
  timeZone: string;
  range: ReportRange;
  since: Date;
  until: Date;
};

/** Every row in one group: the totals and the previous period's. */
export type Grouping = ReportDimension | "total";

/**
 * What a row is keyed by, on each table. Referral and payment queries join
 * the customer's click (if any), so link, referrer and landing page come
 * from the visit that brought them. Keys are text; null is "missing".
 */
type Keys = { click: SQL | null; referral: SQL; payment: SQL };

const text = (value: SQL | AnyPgColumn) => sql`(${value})::text`;

/** The referrer's host, without "www.", lowercased; null for direct visits. */
const host = (url: AnyPgColumn) =>
  sql`nullif(regexp_replace(lower(substring(${url} from '^[a-zA-Z][a-zA-Z0-9+.-]*://(?:[^@/?#]*@)?([^/:?#]+)')), '^www\\.', ''), '')`;

/** The landing page as host and path, without query string or fragment. */
const page = (url: AnyPgColumn) =>
  sql`nullif(split_part(split_part(regexp_replace(${url}, '^[a-zA-Z][a-zA-Z0-9+.-]*://(?:[^@/?#]*@)?(www\\.)?', '', 'i'), '#', 1), '?', 1), '')`;

const KEYS: Record<Grouping, Keys> = {
  total: { click: sql`'total'`, referral: sql`'total'`, payment: sql`'total'` },
  affiliate: {
    click: text(clicks.affiliateId),
    referral: text(referrals.affiliateId),
    payment: text(commissions.affiliateId),
  },
  program: {
    click: text(clicks.programId),
    referral: text(referrals.programId),
    payment: text(commissions.programId),
  },
  link: {
    click: text(clicks.referralCodeId),
    referral: text(clicks.referralCodeId),
    payment: text(clicks.referralCodeId),
  },
  // A source says how a customer was credited, which a click doesn't have.
  source: {
    click: null,
    referral: text(referrals.source),
    payment: text(referrals.source),
  },
  referrer: {
    click: host(clicks.referrer),
    referral: host(clicks.referrer),
    payment: host(clicks.referrer),
  },
  landing_page: {
    click: page(clicks.landingUrl),
    referral: page(clicks.landingUrl),
    payment: page(clicks.landingUrl),
  },
};

export function groupKeys(by: Grouping): Keys {
  return KEYS[by];
}

/** Rows whose timestamp falls on one of the range's days in its zone. */
export function inRange(
  column: AnyPgColumn,
  query: ReportQuery,
): SQL | undefined {
  return and(
    gte(column, query.since),
    lt(column, query.until),
    sql`to_char(${column} at time zone ${query.timeZone}, 'YYYY-MM-DD') between ${query.range.from} and ${query.range.to}`,
  );
}

/** The workspace, and the one program if asked for, on a table. */
export function inScope(
  table: typeof clicks | typeof referrals | typeof commissions,
  query: ReportQuery,
): SQL | undefined {
  return and(
    eq(table.workspaceId, query.workspaceId),
    query.programId ? eq(table.programId, query.programId) : undefined,
  );
}
