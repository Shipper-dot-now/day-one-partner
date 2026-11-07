import {
  type CommissionAdjustment,
  commissionAdjustments,
  type Executor,
  user,
} from "@dop/db";
import type { z } from "@hono/zod-openapi";
import { and, asc, eq } from "drizzle-orm";
import type { CommissionAdjustmentJson } from "./detail-json.ts";
import { moneyJson } from "./serialize.ts";

type Who = { id: string; name: string } | null;

function adjustmentJson(
  row: CommissionAdjustment,
  by: Who,
): z.infer<typeof CommissionAdjustmentJson> {
  return {
    id: row.id,
    entryId: row.ledgerEntryId,
    amount: moneyJson(row.amount, row.currency),
    reason: row.reason,
    by,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * A commission's hand adjustments, oldest first, with who made each; or
 * just the one with `id`.
 */
export async function adjustmentsOf(
  db: Executor,
  input: { workspaceId: string; commissionId: string; id?: string },
): Promise<z.infer<typeof CommissionAdjustmentJson>[]> {
  const rows = await db
    .select({
      adjustment: commissionAdjustments,
      byId: user.id,
      byName: user.name,
    })
    .from(commissionAdjustments)
    .leftJoin(user, eq(user.id, commissionAdjustments.createdByUserId))
    .where(
      and(
        eq(commissionAdjustments.workspaceId, input.workspaceId),
        eq(commissionAdjustments.commissionId, input.commissionId),
        input.id ? eq(commissionAdjustments.id, input.id) : undefined,
      ),
    )
    .orderBy(
      asc(commissionAdjustments.createdAt),
      asc(commissionAdjustments.id),
    );
  return rows.map(({ adjustment, byId, byName }) =>
    adjustmentJson(
      adjustment,
      byId && byName !== null ? { id: byId, name: byName } : null,
    ),
  );
}
