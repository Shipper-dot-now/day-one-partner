import {
  affiliateCommissionRules,
  affiliates,
  type CommissionColumns,
  importPayoutDetails,
  type MigrationPromoterData,
  migrationRecords,
  referralCodes,
  user,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { ImportPromoter } from "./json.ts";
import {
  existingRecord,
  type ImportContext,
  MigrationConflict,
  recordImport,
} from "./records.ts";

export async function importPromoter(
  ctx: ImportContext,
  row: ImportPromoter,
  options: {
    payout?: MigrationPromoterData["payout"];
    /** What the source pays this promoter instead of the program's rule. */
    commission?: CommissionColumns;
  } = {},
): Promise<boolean> {
  const existing = await existingRecord(ctx, {
    kind: "promoter",
    id: row.id,
    value: row,
  });
  if (existing) {
    if (row.sourceCampaign)
      await ctx.tx
        .update(migrationRecords)
        .set({ sourceCampaign: row.sourceCampaign })
        .where(
          and(
            eq(migrationRecords.workspaceId, ctx.workspaceId),
            eq(migrationRecords.source, ctx.input.source),
            eq(migrationRecords.sourceAccount, ctx.input.sourceAccount),
            eq(migrationRecords.kind, "promoter"),
            eq(migrationRecords.externalId, row.id),
          ),
        );
    if (options.payout)
      await keepMissingDetails(ctx, existing, row, options.payout);
    return false;
  }
  // Importing never verifies an email or grants a workspace/team role.
  await ctx.tx
    .insert(user)
    .values({
      id: crypto.randomUUID(),
      email: row.email,
      name: row.name,
      emailVerified: false,
    })
    .onConflictDoNothing({ target: user.email });
  const [identity] = await ctx.tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, row.email));
  if (!identity)
    throw new MigrationConflict("Could not resolve promoter identity.");
  if (options.payout)
    await keepPayoutDetails(ctx, identity.id, {
      ...options.payout,
      name: row.name,
    });
  await ctx.tx
    .insert(affiliates)
    .values({
      workspaceId: ctx.workspaceId,
      programId: ctx.input.programId,
      userId: identity.id,
      status: row.status,
    })
    .onConflictDoNothing({ target: [affiliates.programId, affiliates.userId] });
  const [affiliate] = await ctx.tx
    .select()
    .from(affiliates)
    .where(
      and(
        eq(affiliates.programId, ctx.input.programId),
        eq(affiliates.userId, identity.id),
        eq(affiliates.workspaceId, ctx.workspaceId),
      ),
    );
  if (!affiliate || affiliate.status !== row.status)
    throw new MigrationConflict(
      `Promoter ${row.id} conflicts with an existing membership.`,
    );
  // A custom rate the company already set (or removed) since is theirs:
  // only a promoter imported for the first time gets the source's.
  if (options.commission)
    await ctx.tx
      .insert(affiliateCommissionRules)
      .values({
        workspaceId: ctx.workspaceId,
        affiliateId: affiliate.id,
        ...options.commission,
      })
      .onConflictDoNothing({ target: affiliateCommissionRules.affiliateId });
  for (const code of row.codes)
    await reserveCode(ctx, { code, affiliateId: affiliate.id });
  await recordImport(ctx, {
    kind: "promoter",
    id: row.id,
    value: row,
    targetId: affiliate.id,
    links: row.links,
    sourceCampaign: row.sourceCampaign,
  });
  return true;
}
/**
 * Where the source paid them, kept for this company alone: a source says
 * what the company running it wants, so another company must never pay
 * there. The promoter's own details replace them once they share those.
 */
async function keepPayoutDetails(
  ctx: ImportContext,
  userId: string,
  payout: NonNullable<MigrationPromoterData["payout"]> & { name: string },
) {
  const email = payout.email.trim().toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254)
    return;
  await importPayoutDetails(ctx.tx, {
    workspaceId: ctx.workspaceId,
    userId,
    method: payout.method,
    email,
    accountName: payout.name.slice(0, 100),
  });
}

/** A repeat import adds the details this company has none of yet. */
async function keepMissingDetails(
  ctx: ImportContext,
  affiliateId: string,
  row: ImportPromoter,
  payout: NonNullable<MigrationPromoterData["payout"]>,
) {
  const [affiliate] = await ctx.tx
    .select({ userId: affiliates.userId })
    .from(affiliates)
    .where(
      and(
        eq(affiliates.id, affiliateId),
        eq(affiliates.workspaceId, ctx.workspaceId),
      ),
    );
  if (affiliate)
    await keepPayoutDetails(ctx, affiliate.userId, {
      ...payout,
      name: row.name,
    });
}

async function reserveCode(
  ctx: ImportContext,
  input: { code: string; affiliateId: string },
) {
  await ctx.tx
    .insert(referralCodes)
    .values({ workspaceId: ctx.workspaceId, ...input })
    .onConflictDoNothing({
      target: [referralCodes.workspaceId, referralCodes.code],
    });
  const [reserved] = await ctx.tx
    .select()
    .from(referralCodes)
    .where(
      and(
        eq(referralCodes.workspaceId, ctx.workspaceId),
        eq(referralCodes.code, input.code),
      ),
    );
  if (reserved?.affiliateId !== input.affiliateId)
    throw new MigrationConflict(
      `Referral code ${input.code} belongs to another promoter.`,
    );
}
