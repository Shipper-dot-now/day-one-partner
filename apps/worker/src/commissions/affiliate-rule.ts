import type { CommissionRule, CommissionTier } from "@dop/core";
import {
  type Affiliate,
  affiliateCommissionRules,
  affiliates,
  commissionRuleOf,
  commissionTiersOf,
  type Executor,
  type Program,
  programs,
} from "@dop/db";
import { and, eq, exists, isNotNull, or, type SQL, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/**
 * The rule an affiliate earns under, with the performance tiers that may
 * raise it: their custom rate when the company set one (which replaces the
 * program's rule, tiers included), otherwise their program's.
 */
export async function ruleFor(
  db: Executor,
  owner: { affiliate: Affiliate; program: Program },
): Promise<{ rule: CommissionRule; tiers: CommissionTier[] | null }> {
  const [custom] = await db
    .select()
    .from(affiliateCommissionRules)
    .where(
      and(
        eq(affiliateCommissionRules.affiliateId, owner.affiliate.id),
        eq(affiliateCommissionRules.workspaceId, owner.affiliate.workspaceId),
      ),
    );
  if (custom) return { rule: commissionRuleOf(custom), tiers: null };
  return {
    rule: commissionRuleOf(owner.program),
    tiers: commissionTiersOf(owner.program),
  };
}

/**
 * The initial percentage an affiliate's sales earn at, as SQL over an
 * `affiliates` row joined to its program and (left) its custom rate: the
 * custom rate's when there is one, even if it has none.
 */
export const initialBasisPointsSql = () =>
  sql<
    number | null
  >`case when ${affiliateCommissionRules.id} is not null then ${affiliateCommissionRules.commissionInitialBasisPoints} else ${programs.commissionInitialBasisPoints} end`;

/** Whether this affiliate's sales earn under a rule with an initial rate. */
export async function earnsInitialRate(
  db: Executor,
  input: { workspaceId: string; affiliateId: string },
): Promise<boolean> {
  const [row] = await db
    .select({ initial: initialBasisPointsSql() })
    .from(affiliates)
    .innerJoin(programs, eq(programs.id, affiliates.programId))
    .leftJoin(
      affiliateCommissionRules,
      eq(affiliateCommissionRules.affiliateId, affiliates.id),
    )
    .where(
      and(
        eq(affiliates.id, input.affiliateId),
        eq(affiliates.workspaceId, input.workspaceId),
      ),
    );
  return row?.initial !== null && row?.initial !== undefined;
}

/**
 * Whether any program or custom rate in the workspace has an initial rate,
 * so its payments need verified Stripe history before they earn.
 */
export function workspaceUsesInitialRates(
  db: Executor,
  workspaceId: PgColumn | string,
): SQL {
  const initialProgram = db
    .select({ id: programs.id })
    .from(programs)
    .where(
      and(
        eq(programs.workspaceId, workspaceId),
        isNotNull(programs.commissionInitialBasisPoints),
      ),
    );
  const initialCustomRate = db
    .select({ id: affiliateCommissionRules.id })
    .from(affiliateCommissionRules)
    .where(
      and(
        eq(affiliateCommissionRules.workspaceId, workspaceId),
        isNotNull(affiliateCommissionRules.commissionInitialBasisPoints),
      ),
    );
  return or(exists(initialProgram), exists(initialCustomRate)) ?? sql`false`;
}
