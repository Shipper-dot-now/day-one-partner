import {
  affiliates,
  type ImportedCustomer,
  importedCustomers,
  migrationRecords,
  referralCodes,
  user,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, eq, sql } from "drizzle-orm";
import { awaitingFirstPayment, noLongerPaying } from "./customer-payment.ts";
import {
  fingerprint,
  type ImportContext,
  MigrationConflict,
} from "./records.ts";
import type { SourceCustomer } from "./source-customers.ts";

type Profile = z.infer<typeof SourceCustomer>;
export async function existingCustomerProfile(
  ctx: ImportContext,
  profile: Profile,
) {
  const [existing] = await ctx.tx
    .select()
    .from(importedCustomers)
    .where(
      and(
        eq(importedCustomers.workspaceId, ctx.workspaceId),
        eq(importedCustomers.source, ctx.input.source),
        eq(importedCustomers.sourceAccount, ctx.input.sourceAccount),
        eq(importedCustomers.externalId, profile.id),
      ),
    );
  const hash = fingerprint({
    programId: ctx.input.programId,
    livemode: ctx.input.livemode,
    cutoverAt: ctx.input.cutoverAt,
    profile,
  });
  if (existing && existing.fingerprint !== hash)
    throw new MigrationConflict(
      `Customer ${profile.id} changed since its previous import. Review the existing customer before changing its source data.`,
    );
  return { existing, hash };
}
export async function importCustomerProfile(
  ctx: ImportContext,
  profile: Profile,
  history?: Pick<
    ImportedCustomer,
    "historyKnown" | "commissionedPayments" | "firstPaidAt" | "historyEvidence"
  >,
) {
  const { existing, hash } = await existingCustomerProfile(ctx, profile);
  if (existing) return false;
  const resolved = await resolveCustomerPromoter(ctx, profile);
  await ctx.tx.insert(importedCustomers).values({
    workspaceId: ctx.workspaceId,
    source: ctx.input.source,
    sourceAccount: ctx.input.sourceAccount,
    externalId: profile.id,
    programId: ctx.input.programId,
    livemode: ctx.input.livemode,
    cutoverAt: new Date(ctx.input.cutoverAt),
    profile,
    fingerprint: hash,
    awaitingFirstPayment: awaitingFirstPayment(profile),
    noLongerPaying: noLongerPaying(profile),
    ...history,
    ...resolved,
  });
  return true;
}
export async function resolveCustomerPromoter(
  ctx: ImportContext,
  profile: Profile,
) {
  const matches = await ctx.tx
    .select({ id: affiliates.id, campaign: migrationRecords.sourceCampaign })
    .from(migrationRecords)
    .innerJoin(
      affiliates,
      sql`${affiliates.id}::text = ${migrationRecords.targetId}`,
    )
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(
      and(
        eq(migrationRecords.workspaceId, ctx.workspaceId),
        eq(migrationRecords.source, ctx.input.source),
        eq(migrationRecords.sourceAccount, ctx.input.sourceAccount),
        eq(migrationRecords.kind, "promoter"),
        eq(affiliates.workspaceId, ctx.workspaceId),
        eq(affiliates.programId, ctx.input.programId),
        profile.promoterId
          ? eq(migrationRecords.externalId, profile.promoterId)
          : eq(user.email, profile.promoterEmail ?? ""),
      ),
    );
  const unique = [...new Set(matches.map((row) => row.id))];
  if (unique.length !== 1)
    return {
      affiliateId: null,
      attributionIssue:
        "Referrer needs review: no unique source promoter match.",
    };
  const affiliateId = unique[0];
  if (
    !affiliateId ||
    !profile.campaign ||
    !matches.some((row) => row.campaign === profile.campaign)
  )
    return {
      affiliateId: null,
      attributionIssue: "Source campaign membership needs confirmation.",
    };
  if (profile.refToken) {
    const [token] = await ctx.tx
      .select({ affiliateId: referralCodes.affiliateId })
      .from(referralCodes)
      .where(
        and(
          eq(referralCodes.workspaceId, ctx.workspaceId),
          eq(referralCodes.code, profile.refToken.toLowerCase()),
        ),
      );
    if (token && token.affiliateId !== affiliateId)
      return {
        affiliateId: null,
        attributionIssue:
          "Source referral token conflicts with the matched promoter.",
      };
  }
  return { affiliateId, attributionIssue: null };
}
export function customerInput(row: ImportedCustomer): ImportContext["input"] {
  return {
    source: row.source,
    sourceAccount: row.sourceAccount,
    programId: row.programId,
    livemode: row.livemode,
    cutoverAt: row.cutoverAt.toISOString(),
    promoters: [],
    customers: [],
    balances: [],
  };
}
