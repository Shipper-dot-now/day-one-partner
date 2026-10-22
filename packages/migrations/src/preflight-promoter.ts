import { referralCodes } from "@dop/db";
import { and, eq, inArray } from "drizzle-orm";
import type { ImportPromoter } from "./json.ts";
import { existingRecord, MigrationConflict } from "./records.ts";
import { reserveStageKeys } from "./staged-keys.ts";
import { affiliateByEmail, type PreflightContext } from "./staged-target.ts";

export async function preflightPromoter(
  ctx: PreflightContext,
  row: ImportPromoter,
) {
  const existing = await existingRecord(ctx, {
    kind: "promoter",
    id: row.id,
    value: row,
  });
  const affiliate = await affiliateByEmail(ctx, row.email);
  const identity = existing ?? affiliate?.id ?? `email:${row.email}`;
  await reserveStageKeys(ctx, [
    { key: `identity:${identity}`, owner: row.status },
    ...row.codes.map((code) => ({ key: `code:${code}`, owner: identity })),
  ]);
  if (existing) return true;
  if (affiliate && affiliate.status !== row.status)
    throw new MigrationConflict(
      `Promoter ${row.id} conflicts with an existing membership.`,
    );
  const reserved = await ctx.tx
    .select()
    .from(referralCodes)
    .where(
      and(
        eq(referralCodes.workspaceId, ctx.workspaceId),
        inArray(referralCodes.code, row.codes),
      ),
    );
  if (reserved.some((code) => code.affiliateId !== affiliate?.id))
    throw new MigrationConflict(
      `Promoter ${row.id} has a referral code that belongs to another promoter.`,
    );
  return false;
}
