import {
  type CommissionRule,
  type CommissionTier,
  commissionRuleProblems,
  commissionTierProblems,
  type Money,
} from "@dop/core";
import {
  affiliates,
  commissionColumns,
  commissionRuleOf,
  commissionTiersOf,
  type Database,
  type Executor,
  isUniqueViolation,
  organization,
  type Program,
  programs,
} from "@dop/db";
import { and, asc, count, eq, sql } from "drizzle-orm";

export type ProgramSettings = {
  name: string;
  slug: string;
  websiteUrl: string;
  approval: Program["approval"];
  attribution: Program["attribution"];
  cookieDays: number;
  holdDays: number;
  customerCouponId: string | null;
  commission: CommissionRule;
  /** Performance tiers for a percentage commission; null for none. */
  commissionTiers: CommissionTier[] | null;
  commissionEmails: boolean;
  /** Commissions above this are held for review; null for no limit. */
  reviewAbove: Money | null;
  /** Sales through an affiliate's paid ad: held for review, or paid. */
  paidAdReferrals: Program["paidAdReferrals"];
  /** Held back from payouts until an affiliate is owed this much; null for none. */
  minimumPayout: Money | null;
};

/** The program's columns for its money limits; absent ones stay as they are. */
function limitColumns(limits: {
  minimumPayout?: Money | null | undefined;
  reviewAbove?: Money | null | undefined;
}) {
  const { minimumPayout, reviewAbove } = limits;
  return {
    ...(minimumPayout !== undefined && {
      minimumPayoutAmount: minimumPayout?.amount ?? null,
      minimumPayoutCurrency: minimumPayout?.currency ?? null,
    }),
    ...(reviewAbove !== undefined && {
      reviewAboveAmount: reviewAbove?.amount ?? null,
      reviewAboveCurrency: reviewAbove?.currency ?? null,
    }),
  };
}

/** Settings to change; absent (or undefined) ones stay as they are. */
export type ProgramChanges = {
  [Key in keyof ProgramSettings]?: ProgramSettings[Key] | undefined;
};

type ProgramWrite =
  | { ok: true; program: Program }
  | { ok: false; reason: "slug_taken" | "not_found" }
  | { ok: false; reason: "invalid_commission"; problems: string[] };

export function listPrograms(db: Database, workspaceId: string) {
  return db
    .select()
    .from(programs)
    .where(eq(programs.workspaceId, workspaceId))
    .orderBy(asc(programs.createdAt));
}

/** One of the workspace's programs, with how many affiliates it has. */
export async function findProgram(
  db: Database,
  input: { workspaceId: string; programId: string },
) {
  const [found] = await db
    .select({
      program: programs,
      affiliates: sql<number>`(select count(*)::int from ${affiliates} where ${affiliates.programId} = ${programs.id})`,
    })
    .from(programs)
    .where(
      and(
        eq(programs.workspaceId, input.workspaceId),
        eq(programs.id, input.programId),
      ),
    );
  return found ?? null;
}

/** How many affiliates each of the workspace's programs has. */
export async function affiliateCounts(db: Database, workspaceId: string) {
  const rows = await db
    .select({ programId: affiliates.programId, affiliates: count() })
    .from(affiliates)
    .where(eq(affiliates.workspaceId, workspaceId))
    .groupBy(affiliates.programId);
  return new Map(rows.map((row) => [row.programId, row.affiliates]));
}

/** A program with its company's name, by its public sign-up slug. */
export async function findPublicProgram(db: Database, slug: string) {
  const [found] = await db
    .select({ program: programs, companyName: organization.name })
    .from(programs)
    .innerJoin(organization, eq(organization.id, programs.workspaceId))
    .where(eq(programs.slug, slug));
  return found ?? null;
}

export async function createProgram(
  db: Database,
  { workspaceId, settings }: { workspaceId: string; settings: ProgramSettings },
): Promise<ProgramWrite> {
  const problems = [
    ...commissionRuleProblems(settings.commission),
    ...commissionTierProblems(settings.commission, settings.commissionTiers),
  ];
  if (problems.length > 0) {
    return { ok: false, reason: "invalid_commission", problems };
  }
  const { commission, minimumPayout, reviewAbove, ...rest } = settings;
  const [program] = await db
    .insert(programs)
    .values({
      workspaceId,
      ...rest,
      ...commissionColumns(commission),
      ...limitColumns({ minimumPayout, reviewAbove }),
    })
    .onConflictDoNothing({ target: programs.slug })
    .returning();
  return program ? { ok: true, program } : { ok: false, reason: "slug_taken" };
}

/**
 * What's wrong with the commission a change leaves the program with: the
 * new rule and tiers, each falling back to the stored one, since tiers
 * only work with a percentage rule. Locks the program until the update.
 */
async function changedCommissionProblems(
  tx: Executor,
  input: { workspaceId: string; programId: string; changes: ProgramChanges },
): Promise<string[]> {
  const { commission, commissionTiers } = input.changes;
  if (commission === undefined && commissionTiers === undefined) return [];
  const [current] = await tx
    .select()
    .from(programs)
    .where(
      and(
        eq(programs.id, input.programId),
        eq(programs.workspaceId, input.workspaceId),
      ),
    )
    .for("update");
  if (!current) return [];
  const rule = commission ?? commissionRuleOf(current);
  const tiers =
    commissionTiers === undefined
      ? commissionTiersOf(current)
      : commissionTiers;
  return [
    ...(commission ? commissionRuleProblems(commission) : []),
    ...commissionTierProblems(rule, tiers),
  ];
}

export async function updateProgram(
  db: Database,
  input: {
    workspaceId: string;
    programId: string;
    changes: ProgramChanges;
  },
): Promise<ProgramWrite> {
  const { commission, minimumPayout, reviewAbove, ...rest } = input.changes;
  try {
    return await db.transaction(async (tx): Promise<ProgramWrite> => {
      const problems = await changedCommissionProblems(tx, input);
      if (problems.length > 0) {
        return { ok: false, reason: "invalid_commission", problems };
      }
      const [program] = await tx
        .update(programs)
        .set({
          ...rest,
          ...(commission ? commissionColumns(commission) : {}),
          ...limitColumns({ minimumPayout, reviewAbove }),
        })
        .where(
          and(
            eq(programs.id, input.programId),
            eq(programs.workspaceId, input.workspaceId),
          ),
        )
        .returning();
      return program
        ? { ok: true, program }
        : { ok: false, reason: "not_found" };
    });
  } catch (error) {
    if (isUniqueViolation(error, "programs_slug_key")) {
      return { ok: false, reason: "slug_taken" };
    }
    throw error;
  }
}
