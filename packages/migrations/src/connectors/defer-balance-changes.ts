import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords as records,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import { planBalances } from "./balance-plan.ts";
import { currentBalances } from "./balance-update-current.ts";
import { sameBalances } from "./balance-update-plan.ts";

/**
 * A refresh may replace a commission with a new ID. Importing only the
 * unseen rows would credit the new owner before the old one is offset.
 * Compare the complete, reconciled snapshot before importing new groups.
 * Changes to existing openings go through Update balances as a unit.
 */
export async function changedOpenings(tx: Executor, item: MigrationConnector) {
  if (!item.notifiedAt || !item.cutoverAt || item.sourceStoppedAt) return false;
  const current = await currentBalances(tx, item, []);
  if (!current.size) return false;
  const scope = and(
    eq(records.workspaceId, item.workspaceId),
    eq(records.connectorId, item.id),
    eq(records.kind, "commission"),
  );
  const plans = await planBalances(tx, {
    where: scope,
    cutoverAt: item.cutoverAt,
  });
  for (const [key, owner] of current) {
    const plan = plans.get(key);
    if (
      (plan && "conflict" in plan) ||
      !sameBalances(owner.balances, plan?.balances ?? [])
    )
      return true;
  }
  return false;
}
