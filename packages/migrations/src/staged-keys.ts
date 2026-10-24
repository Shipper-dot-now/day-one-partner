import { migrationImportKeys } from "@dop/db";
import { and, eq, inArray } from "drizzle-orm";
import { MigrationConflict } from "./records.ts";
import type { PreflightContext } from "./staged-target.ts";

export async function reserveStageKeys(
  ctx: PreflightContext,
  values: { key: string; owner: string }[],
) {
  await ctx.tx
    .insert(migrationImportKeys)
    .values(
      values.map((value) => ({
        ...value,
        workspaceId: ctx.workspaceId,
        importId: ctx.importId,
      })),
    )
    .onConflictDoNothing();
  const stored = await ctx.tx
    .select()
    .from(migrationImportKeys)
    .where(
      and(
        eq(migrationImportKeys.workspaceId, ctx.workspaceId),
        eq(migrationImportKeys.importId, ctx.importId),
        inArray(
          migrationImportKeys.key,
          values.map((value) => value.key),
        ),
      ),
    );
  for (const value of values) {
    if (stored.find((item) => item.key === value.key)?.owner !== value.owner)
      throw new MigrationConflict(
        "The export contains conflicting promoter identities, referral codes, Stripe customers or opening balances. Resolve those records before importing.",
      );
  }
}
