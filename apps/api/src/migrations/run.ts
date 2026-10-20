import { type Database, type Executor, migrationRuns, programs } from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { importBalance } from "./balances.ts";
import { importCustomer } from "./customers.ts";
import type { MigrationInput, MigrationSummary } from "./json.ts";
import { importPromoter } from "./promoters.ts";
import { fingerprint, MigrationConflict } from "./records.ts";

class PreviewRollback extends Error {
  readonly summary: MigrationSummary;
  constructor(summary: MigrationSummary) {
    super("Preview only");
    this.summary = summary;
  }
}
function validateBatch(input: MigrationInput) {
  if (new Date(input.cutoverAt) > new Date())
    throw new MigrationConflict(
      "Cutover must be in the past. Stop old payouts and export the final unpaid balance at that instant.",
    );
  for (const rows of [input.promoters, input.customers, input.balances]) {
    if (new Set(rows.map((row) => row.id)).size !== rows.length)
      throw new MigrationConflict("Duplicate source IDs in one import.");
  }
  for (const row of input.customers) {
    if (
      new Date(row.referredAt) > new Date(input.cutoverAt) ||
      (row.firstPaidAt &&
        (new Date(row.firstPaidAt) > new Date(input.cutoverAt) ||
          new Date(row.firstPaidAt) < new Date(row.referredAt)))
    )
      throw new MigrationConflict(
        `Customer ${row.id} has inconsistent history dates.`,
      );
  }
}
export async function runMigration(
  db: Database,
  options: {
    input: MigrationInput;
    workspaceId: string;
    userId: string;
    preview: boolean;
  },
): Promise<MigrationSummary> {
  const { input, workspaceId, userId, preview } = options;
  validateBatch(input);
  try {
    return await db.transaction(async (tx) => {
      // Same lock as the commission worker: no overlap with earning/reversals.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`money:${workspaceId}`}, 0))`,
      );
      const [program] = await tx
        .select()
        .from(programs)
        .where(
          and(
            eq(programs.id, input.programId),
            eq(programs.workspaceId, workspaceId),
          ),
        );
      if (!program)
        throw new MigrationConflict("Program not found in this workspace.");
      const ctx = { tx, input, workspaceId };
      const summary: MigrationSummary = {
        fingerprint: fingerprint(input),
        promoters: 0,
        customers: 0,
        balances: 0,
        skipped: 0,
        totals: [],
      };
      for (const row of input.promoters) {
        if (await importPromoter(ctx, row)) summary.promoters++;
        else summary.skipped++;
      }
      for (const row of input.customers) {
        if (await importCustomer(ctx, row)) summary.customers++;
        else summary.skipped++;
      }
      summary.totals = await importBalances(ctx, summary);
      if (preview) throw new PreviewRollback(summary);
      await tx
        .insert(migrationRuns)
        .values({
          workspaceId,
          requestedByUserId: userId,
          fingerprint: summary.fingerprint,
          source: input.source,
          sourceAccount: input.sourceAccount,
          programId: input.programId,
          summary: {
            promoters: summary.promoters,
            customers: summary.customers,
            balances: summary.balances,
            skipped: summary.skipped,
          },
        })
        .onConflictDoNothing();
      return summary;
    });
  } catch (error) {
    if (error instanceof PreviewRollback) return error.summary;
    throw error;
  }
}

async function importBalances(
  ctx: { tx: Executor; input: MigrationInput; workspaceId: string },
  summary: MigrationSummary,
) {
  const totals = new Map<string, bigint>();
  for (const row of ctx.input.balances) {
    if (await importBalance(ctx, row)) {
      summary.balances++;
      totals.set(
        row.currency,
        (totals.get(row.currency) ?? 0n) + BigInt(row.amount),
      );
    } else summary.skipped++;
  }
  return [...totals].map(([currency, amount]) => ({
    currency,
    amount: amount.toString(),
  }));
}
