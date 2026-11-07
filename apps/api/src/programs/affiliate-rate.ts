import { type CommissionRule, commissionRuleProblems } from "@dop/core";
import {
  affiliateCommissionRules,
  affiliates,
  commissionColumns,
  type Database,
  type Executor,
} from "@dop/db";
import { emitAffiliateEvent, type JobQueue } from "@dop/queue";
import { and, eq } from "drizzle-orm";

type Target = { workspaceId: string; affiliateId: string };

/** The database, and what announces the change to the company's webhooks. */
export type RateDeps = { db: Database; boss: JobQueue; livemode: boolean };

export type RateWrite =
  | { ok: true }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "invalid_commission"; problems: string[] };

async function inWorkspace(db: Executor, target: Target): Promise<boolean> {
  const [found] = await db
    .select({ id: affiliates.id })
    .from(affiliates)
    .where(
      and(
        eq(affiliates.id, target.affiliateId),
        eq(affiliates.workspaceId, target.workspaceId),
      ),
    )
    .for("update");
  return Boolean(found);
}

function announce(tx: Executor, deps: RateDeps, target: Target) {
  return emitAffiliateEvent(
    tx,
    { type: "affiliate.updated", ...target, livemode: deps.livemode },
    deps.boss,
  );
}

/**
 * Gives the affiliate a custom rate, replacing their program's rule for
 * commissions they earn from now on. Earned ones keep their rule.
 */
export async function setAffiliateRate(
  deps: RateDeps,
  input: Target & { rule: CommissionRule; userId: string },
): Promise<RateWrite> {
  const problems = commissionRuleProblems(input.rule);
  if (problems.length > 0) {
    return { ok: false, reason: "invalid_commission", problems };
  }
  const columns = commissionColumns(input.rule);
  return await deps.db.transaction(async (tx) => {
    if (!(await inWorkspace(tx, input)))
      return { ok: false, reason: "not_found" } as const;
    await tx
      .insert(affiliateCommissionRules)
      .values({
        workspaceId: input.workspaceId,
        affiliateId: input.affiliateId,
        updatedByUserId: input.userId,
        ...columns,
      })
      .onConflictDoUpdate({
        target: affiliateCommissionRules.affiliateId,
        set: {
          ...columns,
          updatedByUserId: input.userId,
          updatedAt: new Date(),
        },
      });
    await announce(tx, deps, input);
    return { ok: true } as const;
  });
}

/** Puts the affiliate back on their program's rule. */
export function removeAffiliateRate(
  deps: RateDeps,
  target: Target,
): Promise<boolean> {
  return deps.db.transaction(async (tx) => {
    if (!(await inWorkspace(tx, target))) return false;
    const removed = await tx
      .delete(affiliateCommissionRules)
      .where(
        and(
          eq(affiliateCommissionRules.affiliateId, target.affiliateId),
          eq(affiliateCommissionRules.workspaceId, target.workspaceId),
        ),
      )
      .returning({ id: affiliateCommissionRules.id });
    if (removed.length > 0) await announce(tx, deps, target);
    return true;
  });
}
