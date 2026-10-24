import {
  affiliates,
  migrationImportRows,
  migrationRecords,
  user,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import { ImportPromoter } from "./json.ts";
import { type ImportContext, MigrationConflict } from "./records.ts";

export type PreflightContext = ImportContext & { importId: string };
export async function affiliateByEmail(ctx: ImportContext, email: string) {
  const [affiliate] = await ctx.tx
    .select({ id: affiliates.id, status: affiliates.status, email: user.email })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(
      and(
        eq(affiliates.workspaceId, ctx.workspaceId),
        eq(affiliates.programId, ctx.input.programId),
        eq(user.email, email),
      ),
    );
  return affiliate;
}
export async function preparedTarget(
  ctx: PreflightContext,
  promoterId: string,
) {
  const [existing] = await ctx.tx
    .select()
    .from(migrationRecords)
    .where(
      and(
        eq(migrationRecords.workspaceId, ctx.workspaceId),
        eq(migrationRecords.source, ctx.input.source),
        eq(migrationRecords.sourceAccount, ctx.input.sourceAccount),
        eq(migrationRecords.kind, "promoter"),
        eq(migrationRecords.externalId, promoterId),
      ),
    );
  if (existing) {
    const [affiliate] = await ctx.tx
      .select({ id: affiliates.id, email: user.email })
      .from(affiliates)
      .innerJoin(user, eq(user.id, affiliates.userId))
      .where(
        and(
          eq(affiliates.id, existing.targetId),
          eq(affiliates.workspaceId, ctx.workspaceId),
          eq(affiliates.programId, ctx.input.programId),
        ),
      );
    if (!affiliate)
      throw new MigrationConflict(
        `Promoter ${promoterId} belongs to another program or is no longer available.`,
      );
    return { id: affiliate.id, identity: affiliate.id };
  }
  const [staged] = await ctx.tx
    .select()
    .from(migrationImportRows)
    .where(
      and(
        eq(migrationImportRows.workspaceId, ctx.workspaceId),
        eq(migrationImportRows.importId, ctx.importId),
        eq(migrationImportRows.kind, "promoters"),
        eq(migrationImportRows.externalId, promoterId),
      ),
    );
  if (!staged)
    throw new MigrationConflict(
      `Promoter ${promoterId} must be included in this import or imported first.`,
    );
  const promoter = ImportPromoter.parse(staged.data);
  const affiliate = await affiliateByEmail(ctx, promoter.email);
  return {
    id: affiliate?.id ?? null,
    identity: affiliate?.id ?? `email:${promoter.email}`,
  };
}
