import {
  affiliates,
  commissions,
  type Database,
  ledgerBalances,
  ledgerEntries,
  reconciliationRuns,
  user,
} from "@dop/db";
import { type z, z as zod } from "@hono/zod-openapi";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { totalsByCurrency } from "../ledger/totals.ts";
import type {
  CommissionJson,
  CommissionTotalsJson,
  ReconciliationRunJson,
} from "./json.ts";
import { commissionToJson } from "./serialize.ts";

/** Each commission's net: the sum of its ledger entries. */
const nets = (db: Database) =>
  db
    .select({
      commissionId: ledgerEntries.commissionId,
      net: sql<string>`sum(${ledgerEntries.amount})`.as("net"),
    })
    .from(ledgerEntries)
    .groupBy(ledgerEntries.commissionId)
    .as("nets");

/**
 * Commissions after `before` in the list's order (newest payment first,
 * ties by id), so pages never skip or repeat one.
 */
function olderThan(
  db: Database,
  cursor: { workspaceId: string; before: string },
) {
  // Only this workspace's commissions can be a cursor: another's would
  // reveal when it was paid.
  const row = db
    .select({ paidAt: commissions.paidAt, id: commissions.id })
    .from(commissions)
    .where(
      and(
        eq(commissions.id, cursor.before),
        eq(commissions.workspaceId, cursor.workspaceId),
      ),
    );
  return sql`(${commissions.paidAt}, ${commissions.id}) < (select paid_at, id from (${row}) as cursor)`;
}

/** A workspace's commissions, newest payment first, a page at a time. */
export async function listCommissions(
  db: Database,
  input: {
    workspaceId: string;
    livemode: boolean;
    heldOnly: boolean;
    before: string | null;
    limit: number;
    now: Date;
  },
): Promise<z.infer<typeof CommissionJson>[]> {
  const net = nets(db);
  const rows = await db
    .select({
      commission: commissions,
      net: net.net,
      affiliateName: user.name,
      affiliateEmail: user.email,
    })
    .from(commissions)
    .innerJoin(affiliates, eq(affiliates.id, commissions.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .leftJoin(net, eq(net.commissionId, commissions.id))
    .where(
      and(
        eq(commissions.workspaceId, input.workspaceId),
        eq(commissions.livemode, input.livemode),
        input.heldOnly
          ? and(
              eq(commissions.review, "held"),
              isNull(commissions.reassignedAt),
            )
          : undefined,
        input.before
          ? olderThan(db, {
              workspaceId: input.workspaceId,
              before: input.before,
            })
          : undefined,
      ),
    )
    .orderBy(desc(commissions.paidAt), desc(commissions.id))
    .limit(input.limit);
  return rows.map(
    ({ commission: c, net: left, affiliateName, affiliateEmail }) => {
      return commissionToJson({
        commission: c,
        net: BigInt(left ?? "0"),
        affiliate: {
          id: c.affiliateId,
          name: affiliateName,
          email: affiliateEmail,
        },
        now: input.now,
      });
    },
  );
}

/**
 * What's owed, by currency: pending (still refundable), due (owed now, net
 * of payouts), held for review, and paid out. Limited to one workspace, or
 * one affiliate.
 */
export async function commissionTotals(
  db: Database,
  input: {
    workspaceId?: string;
    affiliateId?: string;
    livemode: boolean;
    now: Date;
  },
): Promise<z.infer<typeof CommissionTotalsJson>[]> {
  const balances = await ledgerBalances(db, {
    livemode: input.livemode,
    workspaceId: input.workspaceId,
    affiliateIds: input.affiliateId ? [input.affiliateId] : undefined,
    now: input.now,
  });
  return totalsByCurrency(balances);
}

const Counts = zod.record(zod.string(), zod.number());

/** The workspace's latest check against Stripe, if one has run. */
export async function latestReconciliation(
  db: Database,
  workspaceId: string,
  livemode: boolean,
): Promise<z.infer<typeof ReconciliationRunJson> | null> {
  const [run] = await db
    .select()
    .from(reconciliationRuns)
    .where(
      and(
        eq(reconciliationRuns.workspaceId, workspaceId),
        eq(reconciliationRuns.livemode, livemode),
      ),
    )
    .orderBy(desc(reconciliationRuns.finishedAt))
    .limit(1);
  if (!run) return null;
  return {
    status: run.status,
    checked: Counts.parse(run.checked),
    fixed: Counts.parse(run.fixed),
    error: run.error,
    finishedAt: run.finishedAt.toISOString(),
  };
}
