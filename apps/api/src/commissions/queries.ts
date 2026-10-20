import { commissionStatus } from "@dop/core";
import {
  affiliates,
  commissions,
  type Database,
  ledgerEntries,
  reconciliationRuns,
  user,
} from "@dop/db";
import { type z, z as zod } from "@hono/zod-openapi";
import { and, desc, eq, sql } from "drizzle-orm";
import { addImportedBalances } from "./imported-totals.ts";
import type {
  CommissionJson,
  CommissionTotalsJson,
  ReconciliationRunJson,
} from "./json.ts";
import { statusSql } from "./status-sql.ts";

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

const money = (amount: bigint | string, currency: string) => ({
  amount: amount.toString(),
  currency,
});

/**
 * Commissions after `before` in the list's order (newest payment first,
 * ties by id), so pages never skip or repeat one.
 */
function olderThan(db: Database, before: string) {
  const cursor = db
    .select({ paidAt: commissions.paidAt, id: commissions.id })
    .from(commissions)
    .where(eq(commissions.id, before));
  return sql`(${commissions.paidAt}, ${commissions.id}) < (select paid_at, id from (${cursor}) as cursor)`;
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
        input.heldOnly ? eq(commissions.review, "held") : undefined,
        input.before ? olderThan(db, input.before) : undefined,
      ),
    )
    .orderBy(desc(commissions.paidAt), desc(commissions.id))
    .limit(input.limit);
  return rows.map(
    ({ commission: c, net: left, affiliateName, affiliateEmail }) => {
      const remaining = BigInt(left ?? "0");
      return {
        id: c.id,
        affiliate: {
          id: c.affiliateId,
          name: affiliateName,
          email: affiliateEmail,
        },
        stripeCustomerId: c.stripeCustomerId,
        stripeInvoiceId: c.stripeInvoiceId,
        stripePaymentIntentId: c.stripePaymentIntentId,
        sale: money(c.paidAmount, c.saleCurrency),
        earned: money(c.amount, c.currency),
        net: money(remaining, c.currency),
        status: commissionStatus({
          review: c.review,
          net: remaining,
          dueAt: c.dueAt,
          now: input.now,
        }),
        reviewReason: c.reviewReason,
        paidAt: c.paidAt.toISOString(),
        dueAt: c.dueAt.toISOString(),
      };
    },
  );
}

/**
 * What's owed, by currency and status: pending (still refundable), due,
 * and held for review. Limited to one workspace, or one affiliate.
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
  const net = nets(db);
  const left = sql`coalesce(${net.net}, 0)`;
  const status = statusSql(left, input.now);
  const sumWhen = (wanted: string) =>
    sql<string>`coalesce(sum(${left}) filter (where ${status} = ${wanted}), 0)`;
  const rows = await db
    .select({
      currency: commissions.currency,
      pending: sumWhen("pending"),
      due: sumWhen("due"),
      held: sumWhen("held"),
    })
    .from(commissions)
    .leftJoin(net, eq(net.commissionId, commissions.id))
    .where(
      and(
        eq(commissions.livemode, input.livemode),
        input.workspaceId
          ? eq(commissions.workspaceId, input.workspaceId)
          : undefined,
        input.affiliateId
          ? eq(commissions.affiliateId, input.affiliateId)
          : undefined,
      ),
    )
    .groupBy(commissions.currency)
    .orderBy(commissions.currency);
  return addImportedBalances(
    db,
    input,
    rows.map((row) => ({
      currency: row.currency,
      pending: BigInt(row.pending).toString(),
      due: BigInt(row.due).toString(),
      held: BigInt(row.held).toString(),
    })),
  );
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
