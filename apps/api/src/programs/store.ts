import { type CommissionRule, commissionRuleProblems } from "@dop/core";
import {
  affiliates,
  commissionColumns,
  type Database,
  isUniqueViolation,
  organization,
  type Program,
  programs,
} from "@dop/db";
import { and, asc, count, eq } from "drizzle-orm";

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
  commissionEmails: boolean;
};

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
  const problems = commissionRuleProblems(settings.commission);
  if (problems.length > 0) {
    return { ok: false, reason: "invalid_commission", problems };
  }
  const { commission, ...rest } = settings;
  const [program] = await db
    .insert(programs)
    .values({ workspaceId, ...rest, ...commissionColumns(commission) })
    .onConflictDoNothing({ target: programs.slug })
    .returning();
  return program ? { ok: true, program } : { ok: false, reason: "slug_taken" };
}

export async function updateProgram(
  db: Database,
  input: {
    workspaceId: string;
    programId: string;
    changes: ProgramChanges;
  },
): Promise<ProgramWrite> {
  const { commission, ...rest } = input.changes;
  const problems = commission ? commissionRuleProblems(commission) : [];
  if (problems.length > 0) {
    return { ok: false, reason: "invalid_commission", problems };
  }
  try {
    const [program] = await db
      .update(programs)
      .set({ ...rest, ...(commission ? commissionColumns(commission) : {}) })
      .where(
        and(
          eq(programs.id, input.programId),
          eq(programs.workspaceId, input.workspaceId),
        ),
      )
      .returning();
    return program ? { ok: true, program } : { ok: false, reason: "not_found" };
  } catch (error) {
    if (isUniqueViolation(error, "programs_slug_key")) {
      return { ok: false, reason: "slug_taken" };
    }
    throw error;
  }
}
