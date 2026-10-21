import { affiliates, commissions, referrals } from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { ImportCustomer } from "./json.ts";
import {
  existingRecord,
  type ImportContext,
  MigrationConflict,
  promoterTarget,
  recordImport,
} from "./records.ts";

export async function importCustomer(
  ctx: ImportContext,
  row: ImportCustomer,
): Promise<boolean> {
  if (await existingRecord(ctx, { kind: "customer", id: row.id, value: row }))
    return false;
  const affiliateId = await promoterTarget(ctx, row.promoterId);
  const [affiliate] = await ctx.tx
    .select()
    .from(affiliates)
    .where(
      and(
        eq(affiliates.id, affiliateId),
        eq(affiliates.workspaceId, ctx.workspaceId),
        eq(affiliates.programId, ctx.input.programId),
      ),
    );
  if (!affiliate)
    throw new MigrationConflict(
      `Promoter ${row.promoterId} belongs to a different program.`,
    );
  const [existing] = await ctx.tx
    .select()
    .from(referrals)
    .where(
      and(
        eq(referrals.workspaceId, ctx.workspaceId),
        eq(referrals.livemode, ctx.input.livemode),
        eq(referrals.stripeCustomerId, row.stripeCustomerId),
      ),
    );
  if (existing)
    throw new MigrationConflict(
      `Customer ${row.id} already has attribution. Existing referrals are never overwritten.`,
    );
  const [earned] = await ctx.tx
    .select({ id: commissions.id })
    .from(commissions)
    .where(
      and(
        eq(commissions.workspaceId, ctx.workspaceId),
        eq(commissions.livemode, ctx.input.livemode),
        eq(commissions.stripeCustomerId, row.stripeCustomerId),
      ),
    )
    .limit(1);
  if (earned)
    throw new MigrationConflict(`Customer ${row.id} already has commissions.`);
  const [created] = await ctx.tx
    .insert(referrals)
    .values({
      workspaceId: ctx.workspaceId,
      programId: ctx.input.programId,
      affiliateId,
      livemode: ctx.input.livemode,
      stripeCustomerId: row.stripeCustomerId,
      source: "import",
      createdAt: new Date(row.referredAt),
      importedCutoverAt: new Date(ctx.input.cutoverAt),
      importedFirstPaidAt: row.firstPaidAt ? new Date(row.firstPaidAt) : null,
      importedCommissioned: row.commissionedPayments,
    })
    .returning({ id: referrals.id });
  if (!created) throw new MigrationConflict("Customer import failed.");
  await recordImport(ctx, {
    kind: "customer",
    id: row.id,
    value: row,
    targetId: created.id,
  });
  return true;
}
