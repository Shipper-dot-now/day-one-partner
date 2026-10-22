import { affiliates, migrationRecords, referralCodes, user } from "@dop/db";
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
