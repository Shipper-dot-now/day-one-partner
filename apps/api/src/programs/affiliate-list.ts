import {
  affiliateCommissionRules,
  affiliates,
  commissionRuleOf,
  type Database,
  user,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { ruleToJson } from "./convert.ts";
import type { AffiliatePageJson } from "./json.ts";
import { codesByAffiliate } from "./queries.ts";

type Filter = {
  workspaceId: string;
  programId: string;
  search: string;
  status?: "pending" | "approved" | "rejected" | "suspended" | undefined;
  before?: string | undefined;
  limit: number;
};

function scope(input: Filter) {
  return and(
    eq(affiliates.workspaceId, input.workspaceId),
    eq(affiliates.programId, input.programId),
  );
}

function olderThan(db: Database, input: Filter) {
  if (!input.before) return undefined;
  const cursor = db
    .select({ appliedAt: affiliates.appliedAt, id: affiliates.id })
    .from(affiliates)
    .where(and(scope(input), eq(affiliates.id, input.before)));
  return sql`(${affiliates.appliedAt}, ${affiliates.id}) < (select applied_at, id from (${cursor}) as cursor)`;
}

/** Literal, case-insensitive name/email search; wildcard characters stay literal. */
export async function listAffiliates(
  db: Database,
  input: Filter,
): Promise<z.infer<typeof AffiliatePageJson>> {
  const matching = and(
    scope(input),
    input.status ? eq(affiliates.status, input.status) : undefined,
    input.search
      ? sql`(strpos(lower(${user.name}), lower(${input.search})) > 0 or strpos(lower(${user.email}), lower(${input.search})) > 0)`
      : undefined,
  );
  const [rows, totals, pending] = await Promise.all([
    db
      .select({
        affiliate: affiliates,
        name: user.name,
        email: user.email,
        rate: affiliateCommissionRules,
      })
      .from(affiliates)
      .innerJoin(user, eq(user.id, affiliates.userId))
      .leftJoin(
        affiliateCommissionRules,
        eq(affiliateCommissionRules.affiliateId, affiliates.id),
      )
      .where(and(matching, olderThan(db, input)))
      .orderBy(desc(affiliates.appliedAt), desc(affiliates.id))
      .limit(input.limit + 1),
    db
      .select({ count: count() })
      .from(affiliates)
      .innerJoin(user, eq(user.id, affiliates.userId))
      .where(matching),
    db
      .select({ count: count() })
      .from(affiliates)
      .where(and(scope(input), eq(affiliates.status, "pending"))),
  ]);
  const page = rows.slice(0, input.limit);
  const codes = await codesByAffiliate(
    db,
    page.map((row) => row.affiliate.id),
  );
  return {
    affiliates: page.map(({ affiliate, name, email, rate }) => ({
      id: affiliate.id,
      name,
      email,
      status: affiliate.status,
      applicationNote: affiliate.applicationNote,
      codes: codes.get(affiliate.id) ?? [],
      appliedAt: affiliate.appliedAt.toISOString(),
      decidedAt: affiliate.decidedAt?.toISOString() ?? null,
      commission: rate ? ruleToJson(commissionRuleOf(rate)) : null,
    })),
    nextBefore:
      rows.length > input.limit ? (page.at(-1)?.affiliate.id ?? null) : null,
    total: totals[0]?.count ?? 0,
    pending: pending[0]?.count ?? 0,
  };
}
