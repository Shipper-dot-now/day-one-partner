import { commissions, ledgerEntries, referrals } from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { ImportBalance, ImportCustomer } from "./json.ts";
import type { NormalizedRow } from "./normalize.ts";
import { preflightPromoter } from "./preflight-promoter.ts";
import { existingRecord, MigrationConflict } from "./records.ts";
import { validateBatch } from "./run.ts";
import { reserveStageKeys } from "./staged-keys.ts";
import { type PreflightContext, preparedTarget } from "./staged-target.ts";

export function preflightRow(ctx: PreflightContext, row: NormalizedRow) {
  if (row.kind === "promoters") return preflightPromoter(ctx, row.data);
  if (row.kind === "customers") return preflightCustomer(ctx, row.data);
  return preflightBalance(ctx, row.data);
}
async function preflightCustomer(ctx: PreflightContext, row: ImportCustomer) {
  validateBatch({ ...ctx.input, customers: [row] });
  await reserveStageKeys(ctx, [
    { key: `customer:${row.stripeCustomerId}`, owner: row.id },
  ]);
  if (await existingRecord(ctx, { kind: "customer", id: row.id, value: row }))
    return true;
  await preparedTarget(ctx, row.promoterId);
  const conditions = and(
    eq(referrals.workspaceId, ctx.workspaceId),
    eq(referrals.livemode, ctx.input.livemode),
    eq(referrals.stripeCustomerId, row.stripeCustomerId),
  );
  const [referral] = await ctx.tx
    .select({ id: referrals.id })
    .from(referrals)
    .where(conditions)
    .limit(1);
  if (referral)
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
  return false;
}
async function preflightBalance(ctx: PreflightContext, row: ImportBalance) {
  const target = await preparedTarget(ctx, row.promoterId);
  await reserveStageKeys(ctx, [
    { key: `opening:${target.identity}:${row.currency}`, owner: row.id },
  ]);
  if (await existingRecord(ctx, { kind: "balance", id: row.id, value: row }))
    return true;
  if (!target.id) return false;
  const [existing] = await ctx.tx
    .select({ id: ledgerEntries.id })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.workspaceId, ctx.workspaceId),
        eq(
          ledgerEntries.idempotencyKey,
          `migration-opening:${target.id}:${ctx.input.livemode}:${row.currency}`,
        ),
      ),
    )
    .limit(1);
  if (existing)
    throw new MigrationConflict(
      `Promoter ${row.promoterId} already has an imported ${row.currency} opening balance. Use a correction, not another snapshot.`,
    );
  return false;
}
