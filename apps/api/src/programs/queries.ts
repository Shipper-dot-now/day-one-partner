import { referralLink } from "@dop/core";
import {
  affiliateCommissionRules,
  affiliates,
  commissionRuleOf,
  type Database,
  ledgerBalances,
  organization,
  programs,
  referralCodes,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { visibleToOwner } from "../embed/invitations.ts";
import { totalsByCurrency } from "../ledger/totals.ts";
import { ruleToJson } from "./convert.ts";
import { filesByProgram, fileToJson } from "./files.ts";
import type { MembershipJson } from "./json.ts";
import { membershipTiers } from "./membership-tiers.ts";
import { postsByProgram, postToJson } from "./posts.ts";

/** Each affiliate's codes, oldest (their first link) first. */
export async function codesByAffiliate(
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
      rate: affiliateCommissionRules,
      companyName: organization.name,
    })
    .from(affiliates)
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .innerJoin(organization, eq(organization.id, affiliates.workspaceId))
    .leftJoin(
      affiliateCommissionRules,
      eq(affiliateCommissionRules.affiliateId, affiliates.id),
    )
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
  const approvedPrograms = rows.filter(approved).map((row) => row.program.id);
  const [balances, posts, files, tiersOf] = await Promise.all([
    ledgerBalances(db, {
      affiliateIds: rows.map((row) => row.affiliate.id),
      livemode: filter.livemode,
      now: filter.now,
    }),
    postsByProgram(db, approvedPrograms),
    filesByProgram(db, approvedPrograms),
    membershipTiers(db, rows, filter.livemode),
  ]);
  return rows.map(({ affiliate, program, rate, companyName }) => ({
    id: affiliate.id,
    status: affiliate.status,
    program: {
      name: program.name,
      slug: program.slug,
      companyName,
      websiteUrl: program.websiteUrl,
      // What this affiliate earns: their custom rate, else the program's.
      commission: ruleToJson(commissionRuleOf(rate ?? program)),
      commissionTiers: tiersOf(affiliate.id).commissionTiers,
    },
    payingCustomers: tiersOf(affiliate.id).payingCustomers,
    links:
      affiliate.status === "approved"
        ? (codes.get(affiliate.id) ?? []).map((code) => ({
            code,
            url: referralLink(program.websiteUrl, code),
          }))
        : [],
    earnings: totalsByCurrency(
      balances.filter((balance) => balance.affiliateId === affiliate.id),
    ),
    posts:
      affiliate.status === "approved"
        ? (posts.get(program.id) ?? []).map(postToJson)
        : [],
    files:
      affiliate.status === "approved"
        ? (files.get(program.id) ?? []).map(fileToJson)
        : [],
  }));
}
