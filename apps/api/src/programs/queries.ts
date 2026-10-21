import { referralLink } from "@dop/core";
import {
  affiliates,
  commissionRuleOf,
  type Database,
  organization,
  programs,
  referralCodes,
  user,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { commissionTotals } from "../commissions/queries.ts";
import { visibleToOwner } from "../embed/invitations.ts";
import { ruleToJson } from "./convert.ts";
import type { AffiliateJson, MembershipJson } from "./json.ts";
import { postsByProgram, postToJson } from "./posts.ts";

/** Each affiliate's codes, oldest (their first link) first. */
async function codesByAffiliate(
  db: Database,
  affiliateIds: string[],
): Promise<Map<string, string[]>> {
  const codes = new Map<string, string[]>();
  if (affiliateIds.length === 0) return codes;
  const rows = await db
    .select({
      affiliateId: referralCodes.affiliateId,
      code: referralCodes.code,
    })
    .from(referralCodes)
    .where(inArray(referralCodes.affiliateId, affiliateIds))
    .orderBy(asc(referralCodes.createdAt));
  for (const row of rows) {
    codes.set(row.affiliateId, [
      ...(codes.get(row.affiliateId) ?? []),
      row.code,
    ]);
  }
  return codes;
}

/** A program's affiliates, newest applications first. */
export async function listAffiliates(
  db: Database,
  input: { workspaceId: string; programId: string },
): Promise<z.infer<typeof AffiliateJson>[]> {
  const rows = await db
    .select({ affiliate: affiliates, name: user.name, email: user.email })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(
      and(
        eq(affiliates.workspaceId, input.workspaceId),
        eq(affiliates.programId, input.programId),
      ),
    )
    .orderBy(desc(affiliates.appliedAt));
  const codes = await codesByAffiliate(
    db,
    rows.map((row) => row.affiliate.id),
  );
  return rows.map(({ affiliate, name, email }) => ({
    id: affiliate.id,
    name,
    email,
    status: affiliate.status,
    applicationNote: affiliate.applicationNote,
    codes: codes.get(affiliate.id) ?? [],
    appliedAt: affiliate.appliedAt.toISOString(),
    decidedAt: affiliate.decidedAt?.toISOString() ?? null,
  }));
}

/**
 * The programs a user has joined (or one of them), with their links once
 * the company has approved them.
 */
export async function listMemberships(
  db: Database,
  filter: {
    userId: string;
    affiliateId?: string;
    /**
     * Also memberships a company's app created on an existing account that
     * its owner hasn't accepted yet; only the embed page itself shows them.
     */
    includeAwaitingConsent?: boolean;
    livemode: boolean;
    now: Date;
  },
): Promise<z.infer<typeof MembershipJson>[]> {
  const rows = await db
    .select({
      affiliate: affiliates,
      program: programs,
      companyName: organization.name,
    })
    .from(affiliates)
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .innerJoin(organization, eq(organization.id, affiliates.workspaceId))
    .where(
      and(
        eq(affiliates.userId, filter.userId),
        filter.affiliateId ? eq(affiliates.id, filter.affiliateId) : undefined,
        filter.includeAwaitingConsent ? undefined : visibleToOwner(db),
      ),
    )
    .orderBy(desc(affiliates.appliedAt));
  const codes = await codesByAffiliate(
    db,
    rows.map((row) => row.affiliate.id),
  );
  const approved = (row: (typeof rows)[number]) =>
    row.affiliate.status === "approved";
  const [earnings, posts] = await Promise.all([
    Promise.all(
      rows.map(({ affiliate }) =>
        commissionTotals(db, {
          affiliateId: affiliate.id,
          livemode: filter.livemode,
          now: filter.now,
        }),
      ),
    ),
    postsByProgram(
      db,
      rows.filter(approved).map((row) => row.program.id),
    ),
  ]);
  return rows.map(({ affiliate, program, companyName }, i) => ({
    id: affiliate.id,
    status: affiliate.status,
    program: {
      name: program.name,
      slug: program.slug,
      companyName,
      websiteUrl: program.websiteUrl,
      commission: ruleToJson(commissionRuleOf(program)),
    },
    links:
      affiliate.status === "approved"
        ? (codes.get(affiliate.id) ?? []).map((code) => ({
            code,
            url: referralLink(program.websiteUrl, code),
          }))
        : [],
    earnings: earnings[i] ?? [],
    posts:
      affiliate.status === "approved"
        ? (posts.get(program.id) ?? []).map(postToJson)
        : [],
  }));
}
