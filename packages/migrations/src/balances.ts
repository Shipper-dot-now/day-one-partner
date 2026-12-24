import { affiliates, ledgerEntries } from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { ImportBalance } from "./json.ts";
import {
  existingRecord,
  type ImportContext,
  MigrationConflict,
  promoterTarget,
  recordImport,
} from "./records.ts";

// Keep the original fingerprint of payable uploads, which omitted held.
export function uploadedBalance(row: ImportBalance): ImportBalance {
  return row.held ? row : { ...row, held: undefined };
}

// Direct and background imports each accept one final snapshot per
// affiliate, currency and mode. Connector imports may contain several
// separately dated or held parts of the same snapshot.
export function openingSnapshot(
  ctx: ImportContext,
  affiliateId: string,
  currency: string,
) {
  return and(
    eq(ledgerEntries.workspaceId, ctx.workspaceId),
    eq(ledgerEntries.affiliateId, affiliateId),
    eq(ledgerEntries.livemode, ctx.input.livemode),
    eq(ledgerEntries.currency, currency),
    eq(ledgerEntries.kind, "opening_balance"),
  );
}

/**
 * Writes an imported opening balance. `revision` is for updating a
 * connector import's balances: the update reverses the earlier entries and
 * writes these, each under its own key.
 */
export async function importBalance(
  ctx: ImportContext,
  row: ImportBalance,
  options: { revision?: number; upload?: boolean } = {},
): Promise<boolean> {
  if (await existingRecord(ctx, { kind: "balance", id: row.id, value: row }))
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
      `Promoter ${row.promoterId} belongs to another program.`,
    );
  // One balance per currency, plus each not-yet-due part on its own.
  const key = `migration-opening:${affiliateId}:${ctx.input.livemode}:${row.currency}`;
  const idempotencyKey = `${key}${row.held ? ":held" : ""}${row.dueAt ? `:due:${row.id}` : ""}${options.revision ? `:r${options.revision}` : ""}`;
  const [existing] = await ctx.tx
    .select({ id: ledgerEntries.id })
    .from(ledgerEntries)
    .where(
      options.upload
        ? openingSnapshot(ctx, affiliateId, row.currency)
        : and(
            eq(ledgerEntries.workspaceId, ctx.workspaceId),
            eq(ledgerEntries.idempotencyKey, idempotencyKey),
          ),
    )
    .limit(1);
  if (existing)
    throw new MigrationConflict(
      `Promoter ${row.promoterId} already has an imported ${row.currency} opening balance. Use a correction, not another snapshot.`,
    );
  const [entry] = await ctx.tx
    .insert(ledgerEntries)
    .values({
      workspaceId: ctx.workspaceId,
      livemode: ctx.input.livemode,
      affiliateId,
      kind: "opening_balance",
      openingBalanceHeld: row.held ?? false,
      openingBalanceDueAt: row.dueAt ? new Date(row.dueAt) : null,
      amount: BigInt(row.amount),
      currency: row.currency,
      idempotencyKey,
      createdAt: new Date(ctx.input.cutoverAt),
    })
    .returning({ id: ledgerEntries.id });
  if (!entry) throw new MigrationConflict("Balance import failed.");
  await recordImport(ctx, {
    kind: "balance",
    id: row.id,
    value: row,
    targetId: entry.id,
  });
  return true;
}
